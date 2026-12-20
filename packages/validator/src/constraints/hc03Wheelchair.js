import { HARD_CONSTRAINT_ID, VIOLATION_CODE } from '@shaadi/domain';
import { makeViolation } from '../violations.js';

export const hc03Wheelchair = Object.freeze({
  id: HARD_CONSTRAINT_ID.HC_03,
  codes: Object.freeze([VIOLATION_CODE.WHEELCHAIR_VIOLATION]),
  description: 'Guests requiring wheelchair seating must occupy seats 1..wheelchairSlots.',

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
      if (!guest.requiresWheelchair) continue;

      const validSeat =
        Number.isInteger(assignment.seatNumber) &&
        assignment.seatNumber >= 1 &&
        assignment.seatNumber <= table.wheelchairSlots;

      if (!validSeat) {
        violations.push(
          makeViolation({
            constraintId: HARD_CONSTRAINT_ID.HC_03,
            code: VIOLATION_CODE.WHEELCHAIR_VIOLATION,
            tableId: table.id,
            seatNumber: Number.isInteger(assignment.seatNumber) ? assignment.seatNumber : null,
            guestIds: [guest.id],
            message: `Wheelchair-requiring guest "${guest.id}" is at seat ${assignment.seatNumber} of table "${table.label}" (wheelchair slots: 1..${table.wheelchairSlots}).`,
          }),
        );
      }
    }
    return violations;
  },

  /**
   * @param {import('../context.js').ValidationContext} ctx
   * @param {{ guestId: string, toTableId: string, tableGuestIds: Array<string>, availableWheelchairSeats?: number }} move
   * @returns {import('../violations.js').ConstraintViolation | null}
   */
  checkMove(ctx, move) {
    const guest = ctx.guestsById.get(move.guestId);
    const table = ctx.tablesById.get(move.toTableId);
    if (!guest || !table || !guest.requiresWheelchair) return null;

    let wcUsers = 0;
    for (const otherId of move.tableGuestIds) {
      if (ctx.guestsById.get(otherId)?.requiresWheelchair) {
        wcUsers += 1;
      }
    }

    const available = move.availableWheelchairSeats ?? table.wheelchairSlots;
    if (wcUsers + 1 > available) {
      return makeViolation({
        constraintId: HARD_CONSTRAINT_ID.HC_03,
        code: VIOLATION_CODE.WHEELCHAIR_VIOLATION,
        tableId: table.id,
        guestIds: [guest.id],
        message: `Table "${table.label}" has only ${available} wheelchair seats available (${wcUsers} already needed).`,
      });
    }
    return null;
  },
});
