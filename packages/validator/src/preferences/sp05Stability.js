import {
  DEFAULT_WEIGHTS,
  OPTIMIZATION_MODE,
  RSVP_STATUS,
  SOFT_PREFERENCE_ID,
} from '@shaadi/domain';

/**
 * Extract unique first baseline assignment per confirmed guest in canonical order.
 * @param {import('../context.js').ValidationContext} ctx
 * @returns {Array<import('@shaadi/domain').SeatAssignment>}
 */
function getConfirmedBaselineEntries(ctx) {
  if (!Array.isArray(ctx.baselineAssignments) || ctx.baselineAssignments.length === 0) {
    return [];
  }
  const seen = new Set();
  const entries = [];
  for (const item of ctx.baselineAssignments) {
    if (!item || typeof item.guestId !== 'string' || seen.has(item.guestId)) continue;
    const guest = ctx.guestsById.get(item.guestId);
    if (!guest || guest.rsvpStatus !== RSVP_STATUS.CONFIRMED) continue;
    seen.add(item.guestId);
    entries.push(item);
  }
  return entries;
}

/**
 * SP-05 Stability / preserve existing assignments (`PROJECT_REQUIREMENTS.md` §3.3).
 * Over guests assigned in the baseline plan who are still CONFIRMED:
 * 0.85 * [same table] + 0.15 * [same table and same seat].
 */
export const sp05Stability = Object.freeze({
  id: SOFT_PREFERENCE_ID.SP_05,
  defaultWeights: Object.freeze({
    [OPTIMIZATION_MODE.FULL]: DEFAULT_WEIGHTS[OPTIMIZATION_MODE.FULL][SOFT_PREFERENCE_ID.SP_05],
    [OPTIMIZATION_MODE.INCREMENTAL]:
      DEFAULT_WEIGHTS[OPTIMIZATION_MODE.INCREMENTAL][SOFT_PREFERENCE_ID.SP_05],
  }),

  /**
   * @param {import('../context.js').ValidationContext} ctx
   * @returns {boolean}
   */
  isApplicable(ctx) {
    return getConfirmedBaselineEntries(ctx).length > 0;
  },

  /**
   * @param {import('../context.js').ValidationContext} ctx
   * @returns {number}
   */
  score(ctx) {
    const entries = getConfirmedBaselineEntries(ctx);
    if (entries.length === 0) return 0;

    let sum = 0;
    for (const base of entries) {
      const current = ctx.effectiveAssignmentByGuest.get(base.guestId);
      if (!current) continue;
      if (current.tableId === base.tableId) {
        sum += 0.85;
        if (current.seatNumber === base.seatNumber) {
          sum += 0.15;
        }
      }
    }

    return sum / entries.length;
  },
});
