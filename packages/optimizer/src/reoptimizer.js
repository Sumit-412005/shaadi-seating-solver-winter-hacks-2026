import { registryViolation } from './legality.js';
import { Move, moveCapacity } from './state.js';

/**
 * @typedef {Object} RetentionReport
 * @property {Array<string>} retained                                  Guest IDs kept at their baseline table (unlocked).
 * @property {Array<{ guestId: string, reason: string }>} requeued     Still-confirmed guests whose baseline assignment is no longer valid.
 * @property {Array<string>} pruned                                    Baseline guests no longer confirmed or deleted (`HC-06`).
 */

/**
 * INCREMENTAL steps 2–4 (`ARCHITECTURE.md` §9): prune, audit and retain the baseline.
 * Valid locks must already be pinned in `state`. Baseline entries are processed in canonical
 * order (first entry per guest); an entry is retained only if, against everything already kept,
 * its table and seat are still valid (`HC-07`: known table, seat in range, seat unused), a
 * wheelchair user still sits in a wheelchair seat (`HC-03`), and the constraint registry accepts
 * the guest at that table (`HC-01`..`HC-04`). Anything else is removed and its guest re-queued;
 * guests whose lock became invalid are always re-queued (unlocked and re-placed).
 *
 * @param {import('./state.js').SolverState} state
 * @param {{
 *   canonicalBaseline: Array<object>,
 *   validLocks: Array<object>,
 *   invalidLockGuestIds: Array<string>
 * }} params
 * @returns {RetentionReport}
 */
export function retainBaseline(state, { canonicalBaseline, validLocks, invalidLockGuestIds }) {
  const m = state.model;
  const move = new Move(moveCapacity(m));
  const lockedIds = new Set(validLocks.map((a) => a.guestId));
  const invalidLocked = new Set(invalidLockGuestIds);
  const takenSeats = new Set(validLocks.map((a) => `${a.tableId}#${a.seatNumber}`));
  const seen = new Set();
  const retained = [];
  const requeued = [];
  const pruned = [];

  for (const a of canonicalBaseline) {
    if (!a || typeof a.guestId !== 'string' || seen.has(a.guestId)) continue;
    seen.add(a.guestId);
    if (lockedIds.has(a.guestId)) continue;
    const g = m.guestIndexById.get(a.guestId);
    if (g === undefined) {
      pruned.push(a.guestId);
      continue;
    }
    const requeue = (reason) => requeued.push({ guestId: a.guestId, reason });
    if (invalidLocked.has(a.guestId)) {
      requeue('LOCK_INVALIDATED');
      continue;
    }
    const t = m.tableIndexById.get(a.tableId);
    if (t === undefined) {
      requeue('UNKNOWN_TABLE');
      continue;
    }
    if (!Number.isInteger(a.seatNumber) || a.seatNumber < 1 || a.seatNumber > m.cap[t]) {
      requeue('INVALID_SEAT_NUMBER');
      continue;
    }
    const seatKey = `${a.tableId}#${a.seatNumber}`;
    if (takenSeats.has(seatKey)) {
      requeue('DUPLICATE_SEAT_SLOT');
      continue;
    }
    if (m.isWc[g] && a.seatNumber > m.wcSlots[t]) {
      requeue('HC-03');
      continue;
    }
    move.reset().add(g, t);
    const violation = registryViolation(state, move);
    if (violation) {
      requeue(violation.constraintId);
      continue;
    }
    state.apply(move);
    takenSeats.add(seatKey);
    retained.push(a.guestId);
  }

  return { retained, requeued, pruned };
}
