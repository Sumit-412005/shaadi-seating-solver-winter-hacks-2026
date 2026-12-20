import {
  ADJUSTMENT_TYPE,
  ENUM_VALUE_SETS,
  OPTIMIZATION_MODE,
  SLOT_TYPE,
  canonicalizeAssignments,
  compareIds,
  deriveSlotType,
} from '@shaadi/domain';
import { validatePlan } from './validatePlan.js';
import { violationKey } from './violations.js';

/**
 * @typedef {Object} AdjustmentError
 * @property {string} code
 * @property {string} message
 * @property {Array<string>} guestIds
 */

/**
 * @param {string} code
 * @param {string} message
 * @param {Array<string>} [guestIds]
 * @returns {AdjustmentError}
 */
function makeAdjError(code, message, guestIds = []) {
  return {
    code,
    message,
    guestIds: [...guestIds].sort(compareIds),
  };
}

/**
 * Validate a proposed manual seating adjustment (`MOVE`, `SWAP`, `TOGGLE_LOCK`) against
 * lock rules and all hard constraints (`HC-01`..`HC-07`). Does not mutate input arrays.
 *
 * @param {{
 *   snapshot: object,
 *   assignments?: Array<import('@shaadi/domain').SeatAssignment>,
 *   adjustment:
 *     | { type: 'MOVE', guestId: string, toTableId: string, toSeatNumber: number }
 *     | { type: 'SWAP', guestIdA: string, guestIdB: string }
 *     | { type: 'TOGGLE_LOCK', guestId: string, isLocked?: boolean },
 *   mode?: 'FULL'|'INCREMENTAL',
 *   weights?: Record<string, number>,
 *   baselineAssignments?: Array<import('@shaadi/domain').SeatAssignment>
 * }} params
 * @returns {{
 *   isValid: boolean,
 *   errors: Array<AdjustmentError>,
 *   violations: Array<import('./violations.js').ConstraintViolation>,
 *   introducedViolations: Array<import('./violations.js').ConstraintViolation>,
 *   assignments: Array<import('@shaadi/domain').SeatAssignment>,
 *   affectedTableIds: Array<string>,
 *   scoreBreakdown: ReturnType<import('./scorePlan.js').scorePlan> | null
 * }}
 */
export function validateAdjustment({
  snapshot,
  assignments = [],
  adjustment,
  mode = OPTIMIZATION_MODE.FULL,
  weights,
  baselineAssignments,
}) {
  const canonicalAssignments = canonicalizeAssignments(Array.isArray(assignments) ? assignments : []);

  const fail = (errors) => ({
    isValid: false,
    errors,
    violations: [],
    introducedViolations: [],
    assignments: canonicalAssignments,
    affectedTableIds: [],
    scoreBreakdown: null,
  });

  if (!adjustment || typeof adjustment !== 'object' || !ENUM_VALUE_SETS.ADJUSTMENT_TYPE.has(adjustment.type)) {
    return fail([
      makeAdjError('UNKNOWN_ADJUSTMENT_TYPE', `Unsupported adjustment type "${adjustment?.type}".`),
    ]);
  }

  const byGuest = new Map();
  for (const a of canonicalAssignments) {
    let list = byGuest.get(a.guestId);
    if (!list) {
      list = [];
      byGuest.set(a.guestId, list);
    }
    list.push(a);
  }

  const tablesById = new Map((snapshot?.tables ?? []).map((t) => [t.id, t]));
  const nextAssignments = canonicalAssignments.map((a) => ({
    ...a,
    explanations: Array.isArray(a.explanations) ? a.explanations.map((e) => ({ ...e })) : [],
  }));
  const nextByGuest = new Map();
  for (const a of nextAssignments) {
    if (!nextByGuest.has(a.guestId)) nextByGuest.set(a.guestId, a);
  }

  const affectedTables = new Set();

  if (adjustment.type === ADJUSTMENT_TYPE.MOVE) {
    const { guestId, toTableId, toSeatNumber } = adjustment;
    if (
      typeof guestId !== 'string' ||
      guestId.length === 0 ||
      typeof toTableId !== 'string' ||
      toTableId.length === 0 ||
      typeof toSeatNumber !== 'number' ||
      Number.isNaN(toSeatNumber)
    ) {
      return fail([
        makeAdjError('MISSING_FIELD', 'MOVE adjustment requires guestId, toTableId, and numeric toSeatNumber.'),
      ]);
    }

    const matches = byGuest.get(guestId) ?? [];
    if (matches.length === 0) {
      return fail([makeAdjError('GUEST_NOT_ASSIGNED', `Guest "${guestId}" is not assigned.`, [guestId])]);
    }
    if (matches.length > 1) {
      return fail([
        makeAdjError('GUEST_ASSIGNMENT_AMBIGUOUS', `Guest "${guestId}" has multiple assignments.`, [guestId]),
      ]);
    }

    const target = nextByGuest.get(guestId);
    if (target.isLocked) {
      return fail([
        makeAdjError('GUEST_LOCKED', `Guest "${guestId}" has a locked assignment and cannot be moved.`, [guestId]),
      ]);
    }

    const lockedOccupant = canonicalAssignments.find(
      (a) =>
        a.isLocked &&
        a.tableId === toTableId &&
        a.seatNumber === toSeatNumber &&
        a.guestId !== guestId,
    );
    if (lockedOccupant) {
      return fail([
        makeAdjError(
          'SEAT_LOCKED',
          `Target seat ${toSeatNumber} on table "${toTableId}" is locked by guest "${lockedOccupant.guestId}".`,
          [guestId, lockedOccupant.guestId],
        ),
      ]);
    }

    affectedTables.add(target.tableId);
    affectedTables.add(toTableId);

    const destTable = tablesById.get(toTableId);
    target.tableId = toTableId;
    target.seatNumber = toSeatNumber;
    target.slotType = destTable
      ? deriveSlotType(toSeatNumber, destTable.wheelchairSlots)
      : SLOT_TYPE.STANDARD;
  } else if (adjustment.type === ADJUSTMENT_TYPE.SWAP) {
    const { guestIdA, guestIdB } = adjustment;
    if (
      typeof guestIdA !== 'string' ||
      guestIdA.length === 0 ||
      typeof guestIdB !== 'string' ||
      guestIdB.length === 0
    ) {
      return fail([makeAdjError('MISSING_FIELD', 'SWAP adjustment requires guestIdA and guestIdB.')]);
    }
    if (guestIdA === guestIdB) {
      return fail([
        makeAdjError('SAME_GUEST', `Cannot swap guest "${guestIdA}" with themselves.`, [guestIdA]),
      ]);
    }

    const matchesA = byGuest.get(guestIdA) ?? [];
    const matchesB = byGuest.get(guestIdB) ?? [];
    const errors = [];
    if (matchesA.length === 0) {
      errors.push(makeAdjError('GUEST_NOT_ASSIGNED', `Guest "${guestIdA}" is not assigned.`, [guestIdA]));
    } else if (matchesA.length > 1) {
      errors.push(
        makeAdjError('GUEST_ASSIGNMENT_AMBIGUOUS', `Guest "${guestIdA}" has multiple assignments.`, [guestIdA]),
      );
    }
    if (matchesB.length === 0) {
      errors.push(makeAdjError('GUEST_NOT_ASSIGNED', `Guest "${guestIdB}" is not assigned.`, [guestIdB]));
    } else if (matchesB.length > 1) {
      errors.push(
        makeAdjError('GUEST_ASSIGNMENT_AMBIGUOUS', `Guest "${guestIdB}" has multiple assignments.`, [guestIdB]),
      );
    }
    if (errors.length > 0) {
      return fail(errors);
    }

    const a = nextByGuest.get(guestIdA);
    const b = nextByGuest.get(guestIdB);
    if (a.isLocked) {
      errors.push(
        makeAdjError('GUEST_LOCKED', `Guest "${guestIdA}" has a locked assignment and cannot be swapped.`, [
          guestIdA,
        ]),
      );
    }
    if (b.isLocked) {
      errors.push(
        makeAdjError('GUEST_LOCKED', `Guest "${guestIdB}" has a locked assignment and cannot be swapped.`, [
          guestIdB,
        ]),
      );
    }
    if (errors.length > 0) {
      return fail(errors);
    }

    affectedTables.add(a.tableId);
    affectedTables.add(b.tableId);

    const prevTableA = a.tableId;
    const prevSeatA = a.seatNumber;
    a.tableId = b.tableId;
    a.seatNumber = b.seatNumber;
    b.tableId = prevTableA;
    b.seatNumber = prevSeatA;

    const tableForA = tablesById.get(a.tableId);
    const tableForB = tablesById.get(b.tableId);
    a.slotType = tableForA ? deriveSlotType(a.seatNumber, tableForA.wheelchairSlots) : SLOT_TYPE.STANDARD;
    b.slotType = tableForB ? deriveSlotType(b.seatNumber, tableForB.wheelchairSlots) : SLOT_TYPE.STANDARD;
  } else if (adjustment.type === ADJUSTMENT_TYPE.TOGGLE_LOCK) {
    const { guestId, isLocked } = adjustment;
    if (typeof guestId !== 'string' || guestId.length === 0) {
      return fail([makeAdjError('MISSING_FIELD', 'TOGGLE_LOCK adjustment requires guestId.')]);
    }
    if (isLocked !== undefined && typeof isLocked !== 'boolean') {
      return fail([makeAdjError('MISSING_FIELD', 'TOGGLE_LOCK optional isLocked must be a boolean.', [guestId])]);
    }

    const matches = byGuest.get(guestId) ?? [];
    if (matches.length === 0) {
      return fail([makeAdjError('GUEST_NOT_ASSIGNED', `Guest "${guestId}" is not assigned.`, [guestId])]);
    }
    if (matches.length > 1) {
      return fail([
        makeAdjError('GUEST_ASSIGNMENT_AMBIGUOUS', `Guest "${guestId}" has multiple assignments.`, [guestId]),
      ]);
    }

    const target = nextByGuest.get(guestId);
    affectedTables.add(target.tableId);
    target.isLocked = isLocked !== undefined ? isLocked : !target.isLocked;
  }

  const before = validatePlan({
    snapshot,
    assignments: canonicalAssignments,
    mode,
    weights,
    baselineAssignments,
  });
  const after = validatePlan({
    snapshot,
    assignments: nextAssignments,
    mode,
    weights,
    baselineAssignments,
  });

  const beforeKeys = new Set(before.violations.map(violationKey));
  const introducedViolations = after.violations.filter((v) => !beforeKeys.has(violationKey(v)));

  return {
    isValid: after.violations.length === 0,
    errors: [],
    violations: after.violations,
    introducedViolations,
    assignments: canonicalizeAssignments(nextAssignments),
    affectedTableIds: [...affectedTables].sort(compareIds),
    scoreBreakdown: after.scoreBreakdown,
  };
}
