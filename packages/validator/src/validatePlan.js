import { HARD_CONSTRAINT_ID, OPTIMIZATION_MODE } from '@shaadi/domain';
import { buildValidationContext } from './context.js';
import { HARD_CONSTRAINTS } from './constraints/index.js';
import { scorePlan } from './scorePlan.js';
import { sortViolations } from './violations.js';

/**
 * Validate a seating plan against all registered hard constraints (`HC-01`..`HC-07`)
 * and compute the soft-preference `scoreBreakdown` (`ARCHITECTURE.md` §7.2).
 *
 * @param {{
 *   snapshot: object,
 *   assignments?: Array<import('@shaadi/domain').SeatAssignment>,
 *   mode?: 'FULL'|'INCREMENTAL',
 *   weights?: Record<string, number>,
 *   baselineAssignments?: Array<import('@shaadi/domain').SeatAssignment>
 * }} params
 * @returns {{
 *   isValid: boolean,
 *   violations: Array<import('./violations.js').ConstraintViolation>,
 *   violationCounts: Record<string, number>,
 *   scoreBreakdown: ReturnType<typeof scorePlan>
 * }}
 */
export function validatePlan({
  snapshot,
  assignments = [],
  mode = OPTIMIZATION_MODE.FULL,
  weights,
  baselineAssignments,
}) {
  const ctx = buildValidationContext({ snapshot, assignments, baselineAssignments });
  const scoreBreakdown = scorePlan({ ctx, mode, weights });

  /** @type {Record<string, number>} */
  const violationCounts = {
    [HARD_CONSTRAINT_ID.HC_01]: 0,
    [HARD_CONSTRAINT_ID.HC_02]: 0,
    [HARD_CONSTRAINT_ID.HC_03]: 0,
    [HARD_CONSTRAINT_ID.HC_04]: 0,
    [HARD_CONSTRAINT_ID.HC_05]: 0,
    [HARD_CONSTRAINT_ID.HC_06]: 0,
    [HARD_CONSTRAINT_ID.HC_07]: 0,
  };

  const allViolations = [];
  for (const hc of HARD_CONSTRAINTS) {
    const found = hc.checkPlan(ctx);
    violationCounts[hc.id] = found.length;
    if (found.length > 0) {
      allViolations.push(...found);
    }
  }

  const violations = sortViolations(allViolations);

  return {
    isValid: violations.length === 0,
    violations,
    violationCounts,
    scoreBreakdown,
  };
}
