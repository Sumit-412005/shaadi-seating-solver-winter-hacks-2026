import { HARD_CONSTRAINTS } from '@shaadi/validator';
import { NO_CHANGE } from './state.js';

/**
 * Result codes of the fast pre-screen. `LEGAL` means the move may be applied once the
 * constraint registry confirms it (`registryViolation`).
 */
export const LEGALITY = Object.freeze({
  LEGAL: 0,
  LOCKED: 1,
  DUPLICATE_MOVER: 2,
  HC_01: 3,
  HC_02: 4,
  HC_03: 5,
  HC_04: 6,
});

/** Human-readable names for `LEGALITY` codes (statistics and diagnostics). */
export const LEGALITY_NAMES = Object.freeze(['LEGAL', 'LOCKED', 'DUPLICATE_MOVER', 'HC-01', 'HC-02', 'HC-03', 'HC-04']);

/**
 * Index-based pre-screen of a table-level move against locks and `HC-01`..`HC-04`.
 *
 * It mirrors the constraint registry's `checkMove` semantics exactly (each arriving guest is
 * checked against the final composition of its destination table) and is property-tested to
 * agree with `registryViolation`. It only ever *rejects* cheaply: every move the solver applies
 * is additionally confirmed through the registry. Never mutates the assignment.
 *
 * @param {import('./state.js').SolverState} state
 * @param {import('./state.js').Move} move
 * @returns {number} A `LEGALITY` code.
 */
export function fastLegality(state, move) {
  const m = state.model;
  const n = move.n;
  const gs = move.guests;
  const tos = move.to;
  const newTable = state.newTable;
  const tableOf = state.tableOf;

  let code = LEGALITY.LEGAL;
  for (let i = 0; i < n; i++) {
    const g = gs[i];
    if (newTable[g] !== NO_CHANGE) code = LEGALITY.DUPLICATE_MOVER;
    newTable[g] = tos[i];
  }
  if (code === LEGALITY.LEGAL) {
    for (let i = 0; i < n; i++) {
      const g = gs[i];
      const from = tableOf[g];
      const to = tos[i];
      if (from === to) continue;
      // A locked guest may only ever sit at its locked table (placing the pin is allowed).
      if (m.locked[g] && to !== m.lockedTable[g]) {
        code = LEGALITY.LOCKED;
        break;
      }
      const wc = m.isWc[g];
      if (from >= 0) state._touchTable(from, -1, -wc);
      if (to >= 0) state._touchTable(to, 1, wc);
    }
  }
  if (code === LEGALITY.LEGAL) {
    for (let i = 0; i < n && code === LEGALITY.LEGAL; i++) {
      const g = gs[i];
      const to = tos[i];
      if (to < 0 || tableOf[g] === to) continue;
      if (state.count[to] + state.tDelta[to] > m.cap[to]) {
        code = LEGALITY.HC_01;
        break;
      }
      const conf = m.conflicts[g];
      for (let k = 0; k < conf.length; k++) {
        const h = conf[k];
        const hNew = newTable[h];
        const hTo = hNew !== NO_CHANGE ? hNew : tableOf[h];
        if (hTo === to) {
          code = LEGALITY.HC_02;
          break;
        }
      }
      if (code !== LEGALITY.LEGAL) break;
      if (m.isWc[g] && state.wcCount[to] + state.tWcDelta[to] > m.availWc[to]) {
        code = LEGALITY.HC_03;
        break;
      }
      if (m.isWarm[g] && !m.warmTable[to]) {
        code = LEGALITY.HC_04;
        break;
      }
    }
  }
  for (let i = 0; i < n; i++) newTable[gs[i]] = NO_CHANGE;
  state._clearTouchedTables();
  return code;
}

/**
 * Build the registry's `tableGuestIds` for guest `g` arriving at table `to`: the final
 * composition of `to` after the whole move, excluding `g` itself. Requires `newTable` marks.
 * @param {import('./state.js').SolverState} state
 * @param {import('./state.js').Move} move
 * @param {number} to
 * @param {number} g
 * @returns {Array<string>}
 */
function finalTableGuestIds(state, move, to, g) {
  const m = state.model;
  const newTable = state.newTable;
  let changes = false;
  for (let i = 0; i < move.n; i++) {
    const h = move.guests[i];
    if (h === g) continue;
    const from = state.tableOf[h];
    const dest = move.to[i];
    if (from === dest) continue;
    if (from === to || dest === to) {
      changes = true;
      break;
    }
  }
  if (!changes) return state.memberIds[to];

  const ids = [];
  for (const h of state.members[to]) {
    const dest = newTable[h];
    if (dest !== NO_CHANGE && dest !== to) continue; // departing
    ids.push(m.guestIds[h]);
  }
  for (let i = 0; i < move.n; i++) {
    const h = move.guests[i];
    if (h === g) continue;
    if (move.to[i] === to && state.tableOf[h] !== to) ids.push(m.guestIds[h]);
  }
  return ids;
}

/**
 * Authoritative legality check through the validator's hard-constraint registry
 * (`ARCHITECTURE.md` §2.1, §8.4): every guest arriving at a table is checked with
 * `checkMove(ctx, { guestId, toTableId, tableGuestIds, availableWheelchairSeats })` against the
 * final composition of that table. Registry entries without an incremental check (`HC-05`..
 * `HC-07` return `null`) are covered by solver bookkeeping, Phase 3 and the final `validatePlan`.
 * Locked guests are never moved.
 *
 * @param {import('./state.js').SolverState} state
 * @param {import('./state.js').Move} move
 * @returns {object|null} First violation found, or `null` when legal.
 */
export function registryViolation(state, move) {
  const m = state.model;
  const ctx = m.ctx;
  const newTable = state.newTable;
  for (let i = 0; i < move.n; i++) {
    const g = move.guests[i];
    const to = move.to[i];
    if (m.locked[g] && state.tableOf[g] !== to && to !== m.lockedTable[g]) {
      return {
        constraintId: 'LOCK',
        code: 'GUEST_LOCKED',
        message: `Locked guest "${m.guestIds[g]}" cannot be moved off its locked seat.`,
        guestIds: [m.guestIds[g]],
        tableId: to >= 0 ? m.tableIds[to] : null,
        seatNumber: null,
      };
    }
  }
  for (let i = 0; i < move.n; i++) newTable[move.guests[i]] = move.to[i];
  let violation = null;
  for (let i = 0; i < move.n && violation === null; i++) {
    const g = move.guests[i];
    const to = move.to[i];
    if (to < 0 || state.tableOf[g] === to) continue;
    const checkMoveInput = {
      guestId: m.guestIds[g],
      toTableId: m.tableIds[to],
      tableGuestIds: finalTableGuestIds(state, move, to, g),
      availableWheelchairSeats: m.availWc[to],
    };
    for (const hc of HARD_CONSTRAINTS) {
      const v = hc.checkMove(ctx, checkMoveInput);
      if (v) {
        violation = v;
        break;
      }
    }
  }
  for (let i = 0; i < move.n; i++) newTable[move.guests[i]] = NO_CHANGE;
  return violation;
}

/**
 * Collect every registry violation for placing unplaced guest `g` at each table
 * (diagnostics for `NO_SOLUTION_FOUND`). Returns counts per constraint ID.
 * @param {import('./state.js').SolverState} state
 * @param {number} g
 * @returns {Record<string, number>}
 */
export function blockingConstraintCounts(state, g) {
  const m = state.model;
  const counts = {};
  for (let t = 0; t < m.T; t++) {
    const input = {
      guestId: m.guestIds[g],
      toTableId: m.tableIds[t],
      tableGuestIds: state.memberIds[t],
      availableWheelchairSeats: m.availWc[t],
    };
    for (const hc of HARD_CONSTRAINTS) {
      const v = hc.checkMove(m.ctx, input);
      if (v) counts[v.constraintId] = (counts[v.constraintId] ?? 0) + 1;
    }
  }
  return counts;
}
