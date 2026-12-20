import { OPTIMIZATION_MODE } from '@shaadi/domain';
import { buildValidationContext } from './context.js';
import { SOFT_PREFERENCES, combineScores, resolveWeights } from './preferences/index.js';

/**
 * Score a seating plan using the `SP-01`..`SP-05` soft-preference registry (`PROJECT_REQUIREMENTS.md` §3).
 * Accepts either a pre-built `ctx` (`ValidationContext`) or `{ snapshot, assignments, baselineAssignments }`.
 *
 * @param {{
 *   ctx?: import('./context.js').ValidationContext,
 *   snapshot?: object,
 *   assignments?: Array<import('@shaadi/domain').SeatAssignment>,
 *   mode?: 'FULL'|'INCREMENTAL',
 *   weights?: Record<string, number>,
 *   baselineAssignments?: Array<import('@shaadi/domain').SeatAssignment>
 * }} params
 * @returns {{
 *   total: number,
 *   components: Record<string, number|null>,
 *   weights: Record<string, number>,
 *   applicable: Array<string>,
 *   applicableWeightSum: number,
 *   mode: 'FULL'|'INCREMENTAL',
 *   details: Record<string, { applicable: boolean, score: number|null, weight: number }>
 * }}
 */
export function scorePlan({
  ctx,
  snapshot,
  assignments = [],
  mode = OPTIMIZATION_MODE.FULL,
  weights,
  baselineAssignments,
}) {
  const resolvedWeights = resolveWeights(mode, weights);
  const context =
    ctx ?? buildValidationContext({ snapshot, assignments, baselineAssignments });

  /** @type {Record<string, number|null>} */
  const components = {};
  /** @type {Record<string, { applicable: boolean, score: number|null, weight: number }>} */
  const details = {};

  for (const pref of SOFT_PREFERENCES) {
    const applicable = pref.isApplicable(context);
    const score = applicable ? pref.score(context) : null;
    components[pref.id] = score;
    details[pref.id] = {
      applicable,
      score,
      weight: resolvedWeights[pref.id] ?? 0,
    };
  }

  const { total, applicable, applicableWeightSum } = combineScores(components, resolvedWeights);

  return {
    total,
    components,
    weights: resolvedWeights,
    applicable,
    applicableWeightSum,
    mode,
    details,
  };
}
