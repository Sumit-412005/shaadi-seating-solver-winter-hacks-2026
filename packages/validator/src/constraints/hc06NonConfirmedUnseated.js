import { HARD_CONSTRAINT_ID, RSVP_STATUS, VIOLATION_CODE } from '@shaadi/domain';
import { makeViolation } from '../violations.js';

export const hc06NonConfirmedUnseated = Object.freeze({
  id: HARD_CONSTRAINT_ID.HC_06,
  codes: Object.freeze([VIOLATION_CODE.NON_CONFIRMED_GUEST_SEATED]),
  description: 'PENDING and DECLINED guests must not be seated.',

  /**
   * @param {import('../context.js').ValidationContext} ctx
   * @returns {Array<import('../violations.js').ConstraintViolation>}
   */
  checkPlan(ctx) {
    const violations = [];
    for (const guest of ctx.snapshot.guests) {
      if (guest.rsvpStatus === RSVP_STATUS.CONFIRMED) continue;
      const list = ctx.assignmentsByGuest.get(guest.id);
      if (list && list.length > 0) {
        const first = list[0];
        violations.push(
          makeViolation({
            constraintId: HARD_CONSTRAINT_ID.HC_06,
            code: VIOLATION_CODE.NON_CONFIRMED_GUEST_SEATED,
            guestIds: [guest.id],
            tableId: first.tableId,
            seatNumber: Number.isInteger(first.seatNumber) ? first.seatNumber : null,
            message: `Non-confirmed guest "${guest.id}" (${guest.rsvpStatus}) is seated at table "${first.tableId}".`,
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
