import { ConflictError, InputValidationError, PLAN_STATUS } from '@shaadi/domain';
import { computePlanDiff } from '@shaadi/optimizer';
import { assertNoIssues, booleanIssues, pick, unknownFieldIssues, versionIssues } from '../validation/fields.js';
import { PLAN_KIND, entityNotFound, requireEntity } from './entities.js';
import { planView } from './views.js';

/** Plans that were completely stored and verified. Only their seats are ever shown (`ARCHITECTURE.md` §5.5). */
export const REVIEWABLE_PLAN_STATUSES = Object.freeze([PLAN_STATUS.DRAFT, PLAN_STATUS.ACTIVE, PLAN_STATUS.ARCHIVED]);

const isReviewable = (plan) => REVIEWABLE_PLAN_STATUSES.includes(plan.status);

/**
 * Seating plans: reading, comparing, validating and activating them (`FR-08`, `FR-10`).
 * @param {import('./index.js').ServiceContext} context
 */
export function createPlanService({ repositories, access, planReview, planActivation }) {
  const { plans } = repositories;

  const requirePlan = (eventId, planId) => requireEntity(PLAN_KIND, plans, eventId, planId);

  async function requireReviewablePlan(eventId, planId) {
    const plan = await requirePlan(eventId, planId);
    if (!isReviewable(plan)) {
      throw new ConflictError(`The plan is ${plan.status}, so it has no verified seats.`, {
        code: 'PLAN_NOT_REVIEWABLE',
        details: { entityType: PLAN_KIND.type, entityId: planId, status: plan.status },
      });
    }
    return plan;
  }

  /** The plan with its seats; `assignments` is `null` for a plan that never passed its verification. */
  const withAssignments = async (event, plan) => ({ plan: planView(plan, event), assignments: isReviewable(plan) ? await plans.getAssignments(plan.id) : null });

  return {
    /**
     * Plans without their seats, newest first. The status filter works on each page, so a page can have
     * fewer plans than `limit`; `nextCursor` alone says whether there are more.
     * @param {{ status?: string, limit: number, cursor?: string }} filters  Without a status: all verified plans.
     */
    async list(caller, eventId, { status, ...page }) {
      const event = await access.requireEvent(caller, eventId);
      const { items, nextCursor } = await plans.listNewestFirst(eventId, page);
      return { plans: items.filter((plan) => (status ? plan.status === status : isReviewable(plan))).map((plan) => planView(plan, event)), nextCursor };
    },

    async get(caller, eventId, planId) {
      const event = await access.requireEvent(caller, eventId);
      return withAssignments(event, await requirePlan(eventId, planId));
    },

    async getActive(caller, eventId) {
      const event = await access.requireEvent(caller, eventId);
      if (!event.activePlanId) throw entityNotFound({ ...PLAN_KIND, label: 'Active plan' }, null);
      return withAssignments(event, await requirePlan(eventId, event.activePlanId));
    },

    async getAssignments(caller, eventId, planId) {
      await access.requireEvent(caller, eventId);
      const plan = await requireReviewablePlan(eventId, planId);
      return { planId, planVersion: plan.version, assignments: await plans.getAssignments(planId) };
    },

    /**
     * Compare a plan guest by guest with the plan it was derived from, or with any other plan of the event.
     * It compares what is stored now, so manual adjustments count.
     */
    async diff(caller, eventId, planId, { baselinePlanId: requestedId }) {
      await access.requireEvent(caller, eventId);
      const plan = await requireReviewablePlan(eventId, planId);
      const baselinePlanId = requestedId ?? plan.parentPlanId;
      if (!baselinePlanId) {
        throw new InputValidationError('This plan was not derived from another one. Name the plan to compare it with.', {
          code: 'BASELINE_REQUIRED',
          field: 'baselinePlanId',
          message: '"baselinePlanId" is required for this plan.',
        });
      }
      await requireReviewablePlan(eventId, baselinePlanId);
      const [assignments, baselineAssignments] = await Promise.all([plans.getAssignments(planId), plans.getAssignments(baselinePlanId)]);
      const unlockedDueToInvalidity = baselinePlanId === plan.parentPlanId ? (plan.diffSummary?.unlockedDueToInvalidity ?? []) : [];
      return { planId, baselinePlanId, ...computePlanDiff({ baselineAssignments, assignments, unlockedDueToInvalidity }) };
    },

    /** Check a plan against the current event data. Nothing is stored. */
    async validate(caller, eventId, planId) {
      await access.requireEvent(caller, eventId);
      const plan = await requireReviewablePlan(eventId, planId);
      const { snapshot, assignments: _assignments, baselineAssignments: _baselineAssignments, ...result } = await planReview.reviewPlan(plan);
      return { planId, planVersion: plan.version, inputDataVersion: plan.inputDataVersion, currentDataVersion: snapshot.event.dataVersion, ...result };
    },

    /**
     * Make a plan the active one. If anything is in the way, nothing changes and the previous plan stays
     * active. Activating the active plan again is not an error and changes nothing.
     */
    async activate(caller, eventId, planId, input) {
      const event = await access.requireEvent(caller, eventId);
      const flags = ['acceptStale', 'restoreArchived'];
      assertNoIssues('The activation request is not valid.', [
        ...unknownFieldIssues(input, ['planVersion', ...flags]),
        ...(input.planVersion === undefined ? [] : versionIssues(input.planVersion, 'planVersion')),
        ...booleanIssues(input, flags),
      ]);
      const plan = await requirePlan(eventId, planId);
      if (plan.status === PLAN_STATUS.ACTIVE) return { plan: planView(plan, event) };
      const { activation, history } = await planActivation.prepare(plan, { actorId: caller.sub, ...pick(input, ['planVersion', ...flags]) });
      const activated = await plans.activate({ ...activation, history });
      return { plan: planView(activated, { dataVersion: activation.validatedDataVersion }) };
    },
  };
}
