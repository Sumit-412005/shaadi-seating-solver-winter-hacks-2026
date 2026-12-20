import { HARD_CONSTRAINT_ID, VIOLATION_CODE, deriveSlotType } from '@shaadi/domain';
import { makeViolation } from '../violations.js';

export const hc07SeatSlots = Object.freeze({
  id: HARD_CONSTRAINT_ID.HC_07,
  codes: Object.freeze([
    VIOLATION_CODE.UNKNOWN_REFERENCE,
    VIOLATION_CODE.INVALID_SEAT_NUMBER,
    VIOLATION_CODE.SLOT_TYPE_MISMATCH,
    VIOLATION_CODE.DUPLICATE_SEAT_SLOT,
  ]),
  description: 'Assignments must reference existing guests/tables, valid unique seat slots, and matching slotType.',

  /**
   * @param {import('../context.js').ValidationContext} ctx
   * @returns {Array<import('../violations.js').ConstraintViolation>}
   */
  checkPlan(ctx) {
    const violations = [];

    for (const bad of ctx.malformedAssignments) {
      const guestId = bad && typeof bad === 'object' && typeof bad.guestId === 'string' && bad.guestId ? bad.guestId : null;
      const tableId = bad && typeof bad === 'object' && typeof bad.tableId === 'string' && bad.tableId ? bad.tableId : null;
      violations.push(
        makeViolation({
          constraintId: HARD_CONSTRAINT_ID.HC_07,
          code: VIOLATION_CODE.UNKNOWN_REFERENCE,
          guestIds: guestId ? [guestId] : [],
          tableId,
          seatNumber: null,
          message: 'Assignment entry is malformed or missing required guestId/tableId references.',
        }),
      );
    }

    const slotBuckets = new Map();

    for (const assignment of ctx.assignments) {
      const guestExists = ctx.guestsById.has(assignment.guestId);
      const table = ctx.tablesById.get(assignment.tableId);

      if (!guestExists || !table) {
        const missing = [!guestExists ? `guest "${assignment.guestId}"` : null, !table ? `table "${assignment.tableId}"` : null]
          .filter(Boolean)
          .join(' and ');
        violations.push(
          makeViolation({
            constraintId: HARD_CONSTRAINT_ID.HC_07,
            code: VIOLATION_CODE.UNKNOWN_REFERENCE,
            guestIds: [assignment.guestId],
            tableId: assignment.tableId,
            seatNumber: Number.isInteger(assignment.seatNumber) ? assignment.seatNumber : null,
            message: `Assignment references unknown ${missing}.`,
          }),
        );
        continue;
      }

      if (
        !Number.isInteger(assignment.seatNumber) ||
        assignment.seatNumber < 1 ||
        assignment.seatNumber > table.capacity
      ) {
        violations.push(
          makeViolation({
            constraintId: HARD_CONSTRAINT_ID.HC_07,
            code: VIOLATION_CODE.INVALID_SEAT_NUMBER,
            guestIds: [assignment.guestId],
            tableId: table.id,
            seatNumber: typeof assignment.seatNumber === 'number' ? assignment.seatNumber : null,
            message: `Seat number ${assignment.seatNumber} is invalid for table "${table.label}" (capacity 1..${table.capacity}).`,
          }),
        );
        continue;
      }

      const expectedSlotType = deriveSlotType(assignment.seatNumber, table.wheelchairSlots);
      if (assignment.slotType !== expectedSlotType) {
        violations.push(
          makeViolation({
            constraintId: HARD_CONSTRAINT_ID.HC_07,
            code: VIOLATION_CODE.SLOT_TYPE_MISMATCH,
            guestIds: [assignment.guestId],
            tableId: table.id,
            seatNumber: assignment.seatNumber,
            message: `Seat ${assignment.seatNumber} on table "${table.label}" has slotType "${assignment.slotType}" but expected "${expectedSlotType}".`,
          }),
        );
      }

      const slotKey = `${table.id}#${assignment.seatNumber}`;
      let bucket = slotBuckets.get(slotKey);
      if (!bucket) {
        bucket = { table, seatNumber: assignment.seatNumber, guestIds: [] };
        slotBuckets.set(slotKey, bucket);
      }
      bucket.guestIds.push(assignment.guestId);
    }

    for (const bucket of slotBuckets.values()) {
      if (bucket.guestIds.length > 1) {
        violations.push(
          makeViolation({
            constraintId: HARD_CONSTRAINT_ID.HC_07,
            code: VIOLATION_CODE.DUPLICATE_SEAT_SLOT,
            guestIds: bucket.guestIds,
            tableId: bucket.table.id,
            seatNumber: bucket.seatNumber,
            message: `Seat ${bucket.seatNumber} on table "${bucket.table.label}" is assigned to ${bucket.guestIds.length} guests.`,
          }),
        );
      }
    }

    return violations;
  },

  /**
   * Guaranteed by Phase 3 seat assignment.
   * @returns {null}
   */
  checkMove() {
    return null;
  },
});
