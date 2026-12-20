import {
  DEFAULT_WEIGHTS,
  DOMAIN_LIMITS,
  OPTIMIZATION_MODE,
  SOFT_PREFERENCE_ID,
} from '@shaadi/domain';

const TAU = DOMAIN_LIMITS.MIN_COMFORTABLE_FILL;

/**
 * SP-04 Table utilization (`PROJECT_REQUIREMENTS.md` §3.3).
 * Mean of min(1, (n_t / capacity) / 0.6) over tables with >= 1 effective guest.
 */
export const sp04Utilization = Object.freeze({
  id: SOFT_PREFERENCE_ID.SP_04,
  defaultWeights: Object.freeze({
    [OPTIMIZATION_MODE.FULL]: DEFAULT_WEIGHTS[OPTIMIZATION_MODE.FULL][SOFT_PREFERENCE_ID.SP_04],
    [OPTIMIZATION_MODE.INCREMENTAL]:
      DEFAULT_WEIGHTS[OPTIMIZATION_MODE.INCREMENTAL][SOFT_PREFERENCE_ID.SP_04],
  }),

  /**
   * @param {import('../context.js').ValidationContext} ctx
   * @returns {boolean}
   */
  isApplicable(ctx) {
    return ctx.effectiveGuestsByTable.size > 0;
  },

  /**
   * @param {import('../context.js').ValidationContext} ctx
   * @returns {number}
   */
  score(ctx) {
    if (ctx.effectiveGuestsByTable.size === 0) return 0;

    let sum = 0;
    let usedCount = 0;

    for (const [tableId, guestSet] of ctx.effectiveGuestsByTable.entries()) {
      const n = guestSet.size;
      if (n === 0) continue;
      const table = ctx.tablesById.get(tableId);
      if (!table || table.capacity <= 0) continue;
      usedCount += 1;
      const fill = n / table.capacity;
      sum += Math.min(1, fill / TAU);
    }

    return usedCount === 0 ? 0 : sum / usedCount;
  },
});
