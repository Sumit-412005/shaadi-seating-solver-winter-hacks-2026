import { HARD_CONSTRAINT_ID, TABLE_ZONE, VIOLATION_CODE } from '@shaadi/domain';
import { makeViolation } from '../violations.js';

export const hc04Warm = Object.freeze({
  id: HARD_CONSTRAINT_ID.HC_04,
  codes: Object.freeze([VIOLATION_CODE.WARM_SEATING_VIOLATION]),
  description: 'Guests requiring warm seating must sit at WARM tables.',

  /**
   * @param {import('../context.js').ValidationContext} ctx
   * @returns {Array<import('../violations.js').ConstraintViolation>}
   */
  checkPlan(ctx) {
    const violations = [];
    for (const assignment of ctx.assignments) {
      const guest = ctx.guestsById.get(assignment.guestId);
      const table = ctx.tablesById.get(assignment.tableId);
      if (!guest || !table) continue;
      if (!guest.requiresWarmSeating) continue;

      if (table.zone !== TABLE_ZONE.WARM) {
        violations.push(
          makeViolation({
            constraintId: HARD_CONSTRAINT_ID.HC_04,
            code: VIOLATION_CODE.WARM_SEATING_VIOLATION,
            tableId: table.id,
            seatNumber: Number.isInteger(assignment.seatNumber) ? assignment.seatNumber : null,
            guestIds: [guest.id],
            message: `Warm-requiring guest "${guest.id}" is seated at ${table.zone} table "${table.label}" instead of a WARM table.`,
          }),
        );
      }
    }
    return violations;
  },

  /**
   * @param {import('../context.js').ValidationContext} ctx
   * @param {{ guestId: string, toTableId: string }} move
   * @returns {import('../violations.js').ConstraintViolation | null}
   */
  checkMove(ctx, move) {
    const guest = ctx.guestsById.get(move.guestId);
    const table = ctx.tablesById.get(move.toTableId);
    if (!guest || !table || !guest.requiresWarmSeating) return null;

    if (table.zone !== TABLE_ZONE.WARM) {
      return makeViolation({
        constraintId: HARD_CONSTRAINT_ID.HC_04,
        code: VIOLATION_CODE.WARM_SEATING_VIOLATION,
        tableId: table.id,
        guestIds: [guest.id],
        message: `Warm-requiring guest "${guest.id}" cannot move to ${table.zone} table "${table.label}".`,
      });
    }
    return null;
  },
});
