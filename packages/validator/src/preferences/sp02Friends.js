import {
  DEFAULT_WEIGHTS,
  OPTIMIZATION_MODE,
  RELATION_TYPE,
  RSVP_STATUS,
  SOFT_PREFERENCE_ID,
} from '@shaadi/domain';

/**
 * SP-02 Friend links (`PROJECT_REQUIREMENTS.md` §3.3).
 * Excludes same-family FRIEND edges to avoid double-counting with SP-01.
 */
export const sp02Friends = Object.freeze({
  id: SOFT_PREFERENCE_ID.SP_02,
  defaultWeights: Object.freeze({
    [OPTIMIZATION_MODE.FULL]: DEFAULT_WEIGHTS[OPTIMIZATION_MODE.FULL][SOFT_PREFERENCE_ID.SP_02],
    [OPTIMIZATION_MODE.INCREMENTAL]:
      DEFAULT_WEIGHTS[OPTIMIZATION_MODE.INCREMENTAL][SOFT_PREFERENCE_ID.SP_02],
  }),

  /**
   * @param {import('../context.js').ValidationContext} ctx
   * @returns {boolean}
   */
  isApplicable(ctx) {
    for (const rel of ctx.snapshot.relationships) {
      if (rel.type !== RELATION_TYPE.FRIEND) continue;
      const gA = ctx.guestsById.get(rel.guestIdA);
      const gB = ctx.guestsById.get(rel.guestIdB);
      if (!gA || !gB) continue;
      if (gA.rsvpStatus !== RSVP_STATUS.CONFIRMED || gB.rsvpStatus !== RSVP_STATUS.CONFIRMED) continue;
      if (gA.familyId && gA.familyId === gB.familyId) continue;
      return true;
    }
    return false;
  },

  /**
   * @param {import('../context.js').ValidationContext} ctx
   * @returns {number}
   */
  score(ctx) {
    let matchedWeight = 0;
    let totalWeight = 0;

    for (const rel of ctx.snapshot.relationships) {
      if (rel.type !== RELATION_TYPE.FRIEND) continue;
      const gA = ctx.guestsById.get(rel.guestIdA);
      const gB = ctx.guestsById.get(rel.guestIdB);
      if (!gA || !gB) continue;
      if (gA.rsvpStatus !== RSVP_STATUS.CONFIRMED || gB.rsvpStatus !== RSVP_STATUS.CONFIRMED) continue;
      if (gA.familyId && gA.familyId === gB.familyId) continue;

      const p = rel.priority ?? 1;
      totalWeight += p;

      const tA = ctx.effectiveTableByGuest.get(rel.guestIdA);
      const tB = ctx.effectiveTableByGuest.get(rel.guestIdB);
      if (tA && tB && tA === tB) {
        matchedWeight += p;
      }
    }

    return totalWeight === 0 ? 0 : matchedWeight / totalWeight;
  },
});
