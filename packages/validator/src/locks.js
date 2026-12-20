import {
  RSVP_STATUS,
  TABLE_ZONE,
  buildRelationshipIndexes,
  canonicalizeAssignments,
  canonicalizeSnapshot,
  compareIds,
} from '@shaadi/domain';

/**
 * @typedef {Object} UnlockedAssignmentNotice
 * @property {string} guestId
 * @property {string} tableId
 * @property {number} seatNumber
 * @property {string} reason
 */

/**
 * Audit locked baseline assignments for validity against the current snapshot (`ARCHITECTURE.md` §9).
 * Locked assignments that are no longer valid (non-confirmed, missing table/seat, HC-02..HC-04,
 * duplicate seat/guest) are returned in `unlocked` rather than causing hard failures.
 *
 * @param {{
 *   snapshot: object,
 *   baselineAssignments?: Array<import('@shaadi/domain').SeatAssignment>
 * }} params
 * @returns {{
 *   validLocks: Array<import('@shaadi/domain').SeatAssignment>,
 *   unlocked: Array<UnlockedAssignmentNotice>
 * }}
 */
export function auditLockedAssignments({ snapshot, baselineAssignments = [] }) {
  const canonical = canonicalizeSnapshot(snapshot);
  const guestsById = new Map(canonical.guests.map((g) => [g.id, g]));
  const tablesById = new Map(canonical.tables.map((t) => [t.id, t]));
  const { conflictsByGuest } = buildRelationshipIndexes(canonical.relationships);

  const lockedCandidates = canonicalizeAssignments(
    (Array.isArray(baselineAssignments) ? baselineAssignments : []).filter(
      (a) => a && typeof a === 'object' && a.isLocked === true,
    ),
  );

  const validLocks = [];
  const unlocked = [];
  const acceptedGuests = new Set();
  const acceptedSlots = new Set();
  const acceptedGuestsByTable = new Map();

  for (const assignment of lockedCandidates) {
    const { guestId, tableId, seatNumber } = assignment;
    const guest = guestsById.get(guestId);
    const table = tablesById.get(tableId);

    const reject = (reason) => {
      unlocked.push({ guestId, tableId, seatNumber, reason });
    };

    if (!guest) {
      reject('LOCKED_UNKNOWN_GUEST');
      continue;
    }
    if (guest.rsvpStatus !== RSVP_STATUS.CONFIRMED) {
      reject('LOCKED_GUEST_NOT_CONFIRMED');
      continue;
    }
    if (!table) {
      reject('LOCKED_UNKNOWN_TABLE');
      continue;
    }
    if (!Number.isInteger(seatNumber) || seatNumber < 1 || seatNumber > table.capacity) {
      reject('LOCKED_INVALID_SEAT');
      continue;
    }
    if (acceptedGuests.has(guestId)) {
      reject('LOCKED_DUPLICATE_GUEST');
      continue;
    }
    const slotKey = `${tableId}#${seatNumber}`;
    if (acceptedSlots.has(slotKey)) {
      reject('LOCKED_DUPLICATE_SEAT');
      continue;
    }
    if (guest.requiresWheelchair && seatNumber > table.wheelchairSlots) {
      reject('LOCKED_WHEELCHAIR_VIOLATION');
      continue;
    }
    if (guest.requiresWarmSeating && table.zone !== TABLE_ZONE.WARM) {
      reject('LOCKED_WARM_VIOLATION');
      continue;
    }

    const tableOccupants = acceptedGuestsByTable.get(tableId);
    const conflicts = conflictsByGuest.get(guestId);
    let hasConflict = false;
    if (tableOccupants && conflicts) {
      for (const otherId of tableOccupants) {
        if (conflicts.has(otherId)) {
          hasConflict = true;
          break;
        }
      }
    }
    if (hasConflict) {
      reject('LOCKED_CONFLICT');
      continue;
    }

    acceptedGuests.add(guestId);
    acceptedSlots.add(slotKey);
    if (!tableOccupants) {
      acceptedGuestsByTable.set(tableId, new Set([guestId]));
    } else {
      tableOccupants.add(guestId);
    }
    validLocks.push(assignment);
  }

  unlocked.sort((a, b) => compareIds(a.guestId ?? '', b.guestId ?? ''));

  return { validLocks, unlocked };
}
