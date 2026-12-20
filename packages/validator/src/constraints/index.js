import { hc01Capacity } from './hc01Capacity.js';
import { hc02Conflicts } from './hc02Conflicts.js';
import { hc03Wheelchair } from './hc03Wheelchair.js';
import { hc04Warm } from './hc04Warm.js';
import { hc05ConfirmedSeated } from './hc05ConfirmedSeated.js';
import { hc06NonConfirmedUnseated } from './hc06NonConfirmedUnseated.js';
import { hc07SeatSlots } from './hc07SeatSlots.js';
import { sortViolations } from '../violations.js';

/**
 * Ordered registry of all seven hard constraints (`HC-01`..`HC-07`).
 */
export const HARD_CONSTRAINTS = Object.freeze([
  hc01Capacity,
  hc02Conflicts,
  hc03Wheelchair,
  hc04Warm,
  hc05ConfirmedSeated,
  hc06NonConfirmedUnseated,
  hc07SeatSlots,
]);

const CONSTRAINTS_BY_ID = new Map(HARD_CONSTRAINTS.map((hc) => [hc.id, hc]));

/**
 * Look up a hard-constraint module by its ID (`HC-01`..`HC-07`).
 * @param {string} constraintId
 * @returns {(typeof HARD_CONSTRAINTS)[number] | undefined}
 */
export function getHardConstraint(constraintId) {
  return CONSTRAINTS_BY_ID.get(constraintId);
}

/**
 * Evaluate all hard-constraint `checkMove` checks for a table-level solver move.
 * @param {import('../context.js').ValidationContext} ctx
 * @param {{ guestId: string, toTableId: string, tableGuestIds: Array<string>, availableWheelchairSeats?: number }} move
 * @returns {Array<import('../violations.js').ConstraintViolation>}
 */
export function checkMoveAll(ctx, move) {
  const violations = [];
  for (const hc of HARD_CONSTRAINTS) {
    const v = hc.checkMove(ctx, move);
    if (v) {
      violations.push(v);
    }
  }
  return sortViolations(violations);
}
