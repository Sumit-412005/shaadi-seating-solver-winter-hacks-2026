import { ConflictError, InputValidationError, PLAN_STATUS } from '@shaadi/domain';
import { hardConstraintViolation } from '../errors.js';
import { PLAN_KIND, assertCurrentVersion } from './entities.js';

const WHY_NOT_ACTIVATABLE = Object.freeze({
  [PLAN_STATUS.STAGING]: 'The plan is still being stored and has not been verified.',
  [PLAN_STATUS.ABANDONED]: 'The plan was not completed or did not pass its verification.',
  [PLAN_STATUS.ARCHIVED]: 'The plan was replaced by a later one. Set "restoreArchived" to make it the active plan again.',
  [PLAN_STATUS.ACTIVE]: 'The plan is already active.',
});

const notActivatable = (plan, message) => new ConflictError(message, { code: 'PLAN_NOT_ACTIVATABLE', details: { entityType: PLAN_KIND.type, entityId: plan.id, status: plan.status } });

/**
 * The checks before a plan becomes the active one (`ARCHITECTURE.md` §5.5), for the activation endpoint and
 * for jobs with `activateOnSuccess`. The result is only valid for the event data and the active plan it was
 * made from; the transaction that uses it checks both again.
 *
 * @param {{ planReview: ReturnType<typeof import('./planReview.js').createPlanReview>, history: object, now: () => string }} context
 */
export function createPlanActivation({ planReview, history, now }) {
  return {
    /**
     * @param {import('@shaadi/domain').SeatingPlan} plan
     * @param {{ actorId: string, planVersion?: number, acceptStale?: boolean, restoreArchived?: boolean }} options
     *   `planVersion`: the version that the planner has reviewed. `acceptStale`: activate a plan that was
     *   computed from older event data, if it is still valid. `restoreArchived`: go back to an earlier plan.
     * @returns {Promise<{ activation: object, history: object }>} Input of the activation transaction.
     */
    async prepare(plan, { actorId, planVersion = plan.version, acceptStale = false, restoreArchived = false }) {
      const isAllowed = plan.status === PLAN_STATUS.DRAFT || (plan.status === PLAN_STATUS.ARCHIVED && restoreArchived);
      if (!isAllowed) throw notActivatable(plan, WHY_NOT_ACTIVATABLE[plan.status]);
      assertCurrentVersion(PLAN_KIND, plan, planVersion);

      const { snapshot, inputErrors, violations, isComplete, isStale, validationSummary } = await planReview.reviewPlan(plan);
      if (!isComplete) throw notActivatable(plan, 'Some seats of the plan are missing in the database.');
      if (inputErrors.length > 0) throw new InputValidationError('The event data is not valid, so no plan can be activated.', inputErrors);
      if (violations.length > 0) throw hardConstraintViolation((count) => `The plan violates ${count} with the current event data. Re-optimize it first.`, violations);
      const { dataVersion, activePlanId } = snapshot.event;
      if (isStale && !acceptStale) {
        throw new ConflictError('The event data has changed since this plan was computed. The plan is still valid, but a newly computed one may be better. Set "acceptStale" to activate it anyway.', {
          code: 'PLAN_STALE',
          details: { entityType: PLAN_KIND.type, entityId: plan.id, inputDataVersion: plan.inputDataVersion, currentDataVersion: dataVersion },
        });
      }
      return {
        activation: {
          eventId: plan.eventId,
          planId: plan.id,
          planVersion: plan.version,
          fromStatuses: [plan.status],
          previousPlanId: activePlanId,
          validatedDataVersion: dataVersion,
          validationSummary,
          now: now(),
        },
        history: history.planActivated(plan, { actorId, previousPlanId: activePlanId, isStale }),
      };
    },
  };
}
