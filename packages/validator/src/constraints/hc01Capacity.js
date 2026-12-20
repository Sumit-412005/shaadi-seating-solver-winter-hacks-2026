import { HARD_CONSTRAINT_ID, VIOLATION_CODE } from '@shaadi/domain';
import { makeViolation } from '../violations.js';

export const hc01Capacity = Object.freeze({
  id: HARD_CONSTRAINT_ID.HC_01,
  codes: Object.freeze([VIOLATION_CODE.CAPACITY_EXCEEDED]),
  description: 'Table occupancy must not exceed table capacity.',

  /**
   * @param {import('../context.js').ValidationContext} ctx
   * @returns {Array<import('../violations.js').ConstraintViolation>}
   */
  checkPlan(ctx) {
    const violations = [];
    for (const table of ctx.snapshot.tables) {
      const assigned = ctx.assignmentsByTable.get(table.id) ?? [];
      if (assigned.length > table.capacity) {
        violations.push(
          makeViolation({
            constraintId: HARD_CONSTRAINT_ID.HC_01,
            code: VIOLATION_CODE.CAPACITY_EXCEEDED,
            tableId: table.id,
            guestIds: assigned.map((a) => a.guestId),
            message: `Table "${table.label}" has ${assigned.length} guests assigned, exceeding capacity ${table.capacity}.`,
          }),
        );
      }
    }
    return violations;
  },

  /**
   * @param {import('../context.js').ValidationContext} ctx
   * @param {{ guestId: string, toTableId: string, tableGuestIds: Array<string> }} move
   * @returns {import('../violations.js').ConstraintViolation | null}
   */
  checkMove(ctx, move) {
    const table = ctx.tablesById.get(move.toTableId);
    if (!table) return null;
    if (move.tableGuestIds.length + 1 > table.capacity) {
      return makeViolation({
        constraintId: HARD_CONSTRAINT_ID.HC_01,
        code: VIOLATION_CODE.CAPACITY_EXCEEDED,
        tableId: table.id,
        guestIds: [...move.tableGuestIds, move.guestId],
        message: `Moving guest "${move.guestId}" to table "${table.label}" exceeds capacity ${table.capacity}.`,
      });
    }
    return null;
  },
});
