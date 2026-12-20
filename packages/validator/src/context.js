import {
  RSVP_STATUS,
  buildRelationshipIndexes,
  canonicalizeAssignments,
  canonicalizeSnapshot,
} from '@shaadi/domain';

/**
 * @typedef {Object} ValidationContext
 * @property {ReturnType<typeof canonicalizeSnapshot>} snapshot
 * @property {Array<import('@shaadi/domain').SeatAssignment>} assignments
 * @property {Array<unknown>} malformedAssignments
 * @property {Map<string, import('@shaadi/domain').Guest>} guestsById
 * @property {Array<import('@shaadi/domain').Guest>} confirmedGuests
 * @property {Map<string, import('@shaadi/domain').Table>} tablesById
 * @property {number} maxTableCapacity
 * @property {Map<string, Set<string>>} conflictsByGuest
 * @property {Map<string, Map<string, number>>} friendsByGuest
 * @property {Map<string, import('@shaadi/domain').Relationship>} pairMap
 * @property {Map<string, Array<import('@shaadi/domain').SeatAssignment>>} assignmentsByGuest
 * @property {Map<string, Array<import('@shaadi/domain').SeatAssignment>>} assignmentsByTable
 * @property {Map<string, import('@shaadi/domain').SeatAssignment>} effectiveAssignmentByGuest
 * @property {Map<string, string>} effectiveTableByGuest
 * @property {Map<string, Set<string>>} effectiveGuestsByTable
 * @property {Array<import('@shaadi/domain').SeatAssignment>|undefined} baselineAssignments
 */

/**
 * Build a deterministic, canonical validation & scoring context in O(G + T + C + A).
 * Callers are expected to pass IV-valid snapshots; `checkFeasibility` enforces IV rules beforehand.
 *
 * @param {{
 *   snapshot: object,
 *   assignments?: Array<import('@shaadi/domain').SeatAssignment>,
 *   baselineAssignments?: Array<import('@shaadi/domain').SeatAssignment>
 * }} params
 * @returns {ValidationContext}
 */
export function buildValidationContext({ snapshot, assignments = [], baselineAssignments }) {
  const canonical = canonicalizeSnapshot(snapshot);

  const malformedAssignments = [];
  const wellShaped = [];
  for (const item of Array.isArray(assignments) ? assignments : []) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof item.guestId !== 'string' ||
      item.guestId.length === 0 ||
      typeof item.tableId !== 'string' ||
      item.tableId.length === 0
    ) {
      malformedAssignments.push(item);
    } else {
      wellShaped.push(item);
    }
  }

  const canonicalAssignments = canonicalizeAssignments(wellShaped);

  const guestsById = new Map();
  const confirmedGuests = [];
  for (const guest of canonical.guests) {
    guestsById.set(guest.id, guest);
    if (guest.rsvpStatus === RSVP_STATUS.CONFIRMED) {
      confirmedGuests.push(guest);
    }
  }

  const tablesById = new Map();
  let maxTableCapacity = 0;
  for (const table of canonical.tables) {
    tablesById.set(table.id, table);
    if (table.capacity > maxTableCapacity) {
      maxTableCapacity = table.capacity;
    }
  }

  const { conflictsByGuest, friendsByGuest, pairMap } = buildRelationshipIndexes(
    canonical.relationships,
  );

  const assignmentsByGuest = new Map();
  const assignmentsByTable = new Map();
  const effectiveAssignmentByGuest = new Map();
  const effectiveTableByGuest = new Map();
  const effectiveGuestsByTable = new Map();

  for (const assignment of canonicalAssignments) {
    let guestList = assignmentsByGuest.get(assignment.guestId);
    if (!guestList) {
      guestList = [];
      assignmentsByGuest.set(assignment.guestId, guestList);
    }
    guestList.push(assignment);

    if (tablesById.has(assignment.tableId)) {
      let tableList = assignmentsByTable.get(assignment.tableId);
      if (!tableList) {
        tableList = [];
        assignmentsByTable.set(assignment.tableId, tableList);
      }
      tableList.push(assignment);

      if (!effectiveAssignmentByGuest.has(assignment.guestId)) {
        effectiveAssignmentByGuest.set(assignment.guestId, assignment);
        effectiveTableByGuest.set(assignment.guestId, assignment.tableId);

        let effectiveSet = effectiveGuestsByTable.get(assignment.tableId);
        if (!effectiveSet) {
          effectiveSet = new Set();
          effectiveGuestsByTable.set(assignment.tableId, effectiveSet);
        }
        effectiveSet.add(assignment.guestId);
      }
    }
  }

  const rawBaseline = baselineAssignments ?? canonical.baselineAssignments;
  const resolvedBaseline = rawBaseline !== undefined ? canonicalizeAssignments(rawBaseline) : undefined;

  return {
    snapshot: canonical,
    assignments: canonicalAssignments,
    malformedAssignments,
    guestsById,
    confirmedGuests,
    tablesById,
    maxTableCapacity,
    conflictsByGuest,
    friendsByGuest,
    pairMap,
    assignmentsByGuest,
    assignmentsByTable,
    effectiveAssignmentByGuest,
    effectiveTableByGuest,
    effectiveGuestsByTable,
    baselineAssignments: resolvedBaseline,
  };
}
