import { DEFAULT_WEIGHTS, OPTIMIZATION_MODE, SOFT_PREFERENCE_ID } from '@shaadi/domain';

/**
 * SP-03 Preferred zones (`PROJECT_REQUIREMENTS.md` §3.3).
 * Evaluated over confirmed guests with `preferredZone !== null` and `requiresWarmSeating === false`.
 */
export const sp03PreferredZone = Object.freeze({
  id: SOFT_PREFERENCE_ID.SP_03,
  defaultWeights: Object.freeze({
    [OPTIMIZATION_MODE.FULL]: DEFAULT_WEIGHTS[OPTIMIZATION_MODE.FULL][SOFT_PREFERENCE_ID.SP_03],
    [OPTIMIZATION_MODE.INCREMENTAL]:
      DEFAULT_WEIGHTS[OPTIMIZATION_MODE.INCREMENTAL][SOFT_PREFERENCE_ID.SP_03],
  }),

  /**
   * @param {import('../context.js').ValidationContext} ctx
   * @returns {boolean}
   */
  isApplicable(ctx) {
    for (const guest of ctx.confirmedGuests) {
      if (guest.preferredZone !== null && guest.preferredZone !== undefined && !guest.requiresWarmSeating) {
        return true;
      }
    }
    return false;
  },

  /**
   * @param {import('../context.js').ValidationContext} ctx
   * @returns {number}
   */
  score(ctx) {
    let matched = 0;
    let total = 0;

    for (const guest of ctx.confirmedGuests) {
      if (guest.preferredZone === null || guest.preferredZone === undefined || guest.requiresWarmSeating) {
        continue;
      }
      total += 1;
      const tableId = ctx.effectiveTableByGuest.get(guest.id);
      if (!tableId) continue;
      const table = ctx.tablesById.get(tableId);
      if (table && table.zone === guest.preferredZone) {
        matched += 1;
      }
    }

    return total === 0 ? 0 : matched / total;
  },
});
