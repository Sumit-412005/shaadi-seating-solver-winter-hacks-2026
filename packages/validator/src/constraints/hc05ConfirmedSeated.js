import { HARD_CONSTRAINT_ID, VIOLATION_CODE } from '@shaadi/domain';
import { makeViolation } from '../violations.js';

export const hc05ConfirmedSeated = Object.freeze({
  id: HARD_CONSTRAINT_ID.HC_05,
  codes: Object.freeze([
    VIOLATION_CODE.UNSEATED_CONFIRMED_GUEST,
    VIOLATION_CODE.DUPLICATE_GUEST_ASSIGNMENT,
  ]),
  description: 'Every CONFIRMED guest must have exactly one assignment.',

  /**
   * @param {import('../context.js').ValidationContext} ctx
   * @returns {Array<import('../violations.js').ConstraintViolation>}
   */
  checkPlan(ctx) {
    const violations = [];
    for (const guest of ctx.confirmedGuests) {
      const list = ctx.assignmentsByGuest.get(guest.id) ?? [];
      if (list.length === 0) {
        violations.push(
          makeViolation({
            constraintId: HARD_CONSTRAINT_ID.HC_05,
            code: VIOLATION_CODE.UNSEATED_CONFIRMED_GUEST,
            guestIds: [guest.id],
            tableId: null,
            seatNumber: null,
            message: `Confirmed guest "${guest.id}" has no seat assignment.`,
          }),
        );
      } else if (list.length > 1) {
        const tableList = list.map((a) => `${a.tableId}#${a.seatNumber}`).join(', ');
        violations.push(
          makeViolation({
            constraintId: HARD_CONSTRAINT_ID.HC_05,
            code: VIOLATION_CODE.DUPLICATE_GUEST_ASSIGNMENT,
            guestIds: [guest.id],
            tableId: null,
            seatNumber: null,
            message: `Confirmed guest "${guest.id}" has ${list.length} assignments (${tableList}).`,
          }),
        );
      }
    }
    return violations;
  },

  /**
   * Preserved by construction in solver moves.
   * @returns {null}
   */
  checkMove() {
    return null;
  },
});
