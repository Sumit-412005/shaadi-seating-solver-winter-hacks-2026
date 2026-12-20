import { DEFAULT_WEIGHTS, OPTIMIZATION_MODE, SOFT_PREFERENCE_ID } from '@shaadi/domain';

/**
 * SP-01 Family cohesion (`PROJECT_REQUIREMENTS.md` §3.3).
 * Uses per-family normalization against ideal splitting into ceil(k_f / M) near-equal groups,
 * weighted by family confirmed size k_f.
 */
export const sp01Family = Object.freeze({
  id: SOFT_PREFERENCE_ID.SP_01,
  defaultWeights: Object.freeze({
    [OPTIMIZATION_MODE.FULL]: DEFAULT_WEIGHTS[OPTIMIZATION_MODE.FULL][SOFT_PREFERENCE_ID.SP_01],
    [OPTIMIZATION_MODE.INCREMENTAL]:
      DEFAULT_WEIGHTS[OPTIMIZATION_MODE.INCREMENTAL][SOFT_PREFERENCE_ID.SP_01],
  }),

  /**
   * @param {import('../context.js').ValidationContext} ctx
   * @returns {boolean}
   */
  isApplicable(ctx) {
    if (ctx.maxTableCapacity <= 1) return false;
    const counts = new Map();
    for (const guest of ctx.confirmedGuests) {
      if (!guest.familyId) continue;
      const next = (counts.get(guest.familyId) ?? 0) + 1;
      if (next >= 2) return true;
      counts.set(guest.familyId, next);
    }
    return false;
  },

  /**
   * @param {import('../context.js').ValidationContext} ctx
   * @returns {number}
   */
  score(ctx) {
    const M = ctx.maxTableCapacity;
    if (M <= 1) return 0;

    const membersByFamily = new Map();
    for (const guest of ctx.confirmedGuests) {
      if (!guest.familyId) continue;
      let list = membersByFamily.get(guest.familyId);
      if (!list) {
        list = [];
        membersByFamily.set(guest.familyId, list);
      }
      list.push(guest);
    }

    let weightedSum = 0;
    let totalWeight = 0;

    for (const members of membersByFamily.values()) {
      const k = members.length;
      if (k < 2) continue;

      const tableCounts = new Map();
      for (const member of members) {
        const tableId = ctx.effectiveTableByGuest.get(member.id);
        if (!tableId) continue;
        tableCounts.set(tableId, (tableCounts.get(tableId) ?? 0) + 1);
      }

      let pairs = 0;
      for (const n of tableCounts.values()) {
        if (n >= 2) {
          pairs += (n * (n - 1)) / 2;
        }
      }

      const g = Math.ceil(k / M);
      const q = Math.floor(k / g);
      const r = k % g;
      // r groups of size (q + 1) and (g - r) groups of size q
      const ideal =
        (r * (q + 1) * q) / 2 + ((g - r) * q * (q - 1)) / 2;

      const cohesion = ideal === 0 ? 1 : Math.min(1, pairs / ideal);
      weightedSum += k * cohesion;
      totalWeight += k;
    }

    return totalWeight === 0 ? 0 : weightedSum / totalWeight;
  },
});
