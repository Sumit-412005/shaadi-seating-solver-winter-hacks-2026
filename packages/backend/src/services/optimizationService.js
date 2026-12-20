import { ID_PREFIX, InputValidationError, JOB_STATUS, OPTIMIZATION_MODE, createOptimizationJob } from '@shaadi/domain';
import { checkFeasibility } from '@shaadi/validator';
import { ApiError } from '../errors.js';
import { errorFields } from '../utils/logger.js';
import { assertNoIssues, booleanIssues, unknownFieldIssues } from '../validation/fields.js';
import { clampBudget, parseOptimizationRequest } from '../validation/optimizerInput.js';
import { JOB_KIND, requireEntity } from './entities.js';
import { eventNotFound } from './eventAccess.js';
import { jobFailure } from './jobFailure.js';
import { REVIEWABLE_PLAN_STATUSES } from './planService.js';
import { jobView } from './views.js';

const baselineError = (code, message) => new InputValidationError(message, { code, field: 'baselinePlanId', message });

/**
 * Feasibility reports and optimization jobs (`FR-08`..`FR-10`). The optimizer never runs inside a request:
 * this service stores a job and starts the workflow that works on it (`ARCHITECTURE.md` §10.1).
 * @param {import('./index.js').ServiceContext} context
 */
export function createOptimizationService({ repositories, access, workflow, now, newId, logger }) {
  const { events, plans, jobs } = repositories;

  /** Event defaults, overridden by what the request sets. The stored job is complete, so it can be repeated. */
  const jobOptions = ({ optimizerDefaults }, mode, { weights, budget, ...options }) => ({
    seed: optimizerDefaults.seed,
    ...options,
    weights: { ...optimizerDefaults.weights[mode], ...weights },
    budget: clampBudget({ ...optimizerDefaults.budget, ...budget }),
  });

  /**
   * The plan whose locked seats count and with which the result is compared: the requested one, or the
   * active one. A first plan has none.
   */
  async function chooseBaseline(event, mode, requestedId) {
    const planId = requestedId ?? event.activePlanId;
    if (!planId) {
      if (mode === OPTIMIZATION_MODE.FULL) return null;
      throw baselineError('BASELINE_REQUIRED', 'There is no active plan to start from. Name a plan in "baselinePlanId", or run a full optimization.');
    }
    const plan = await plans.get(event.id, planId);
    if (!plan) throw baselineError('UNKNOWN_PLAN_REFERENCE', '"baselinePlanId" is not a plan of this event.');
    if (!REVIEWABLE_PLAN_STATUSES.includes(plan.status)) throw baselineError('BASELINE_NOT_USABLE', `The plan is ${plan.status}, so it has no verified seats to start from.`);
    return planId;
  }

  async function startJob(caller, eventId, { mode, baselinePlanId, options }) {
    const event = await access.requireEvent(caller, eventId);
    const job = createOptimizationJob({
      id: newId(ID_PREFIX.JOB),
      eventId,
      ownerId: caller.sub,
      mode,
      baselinePlanId: await chooseBaseline(event, mode, baselinePlanId),
      options: jobOptions(event, mode, options),
      createdAt: now(),
    });
    await jobs.create(job);
    try {
      await workflow.start({ eventId, jobId: job.id });
    } catch (error) {
      logger.error('The optimization workflow could not be started.', { eventId, jobId: job.id, ...errorFields(error) });
      const failure = jobFailure('WORKFLOW_START_FAILED');
      await jobs.finish(eventId, job.id, { status: JOB_STATUS.FAILED, changes: { ...failure, timings: { ...job.timings, finishedAt: now() } }, now: now() });
      throw new ApiError(failure.errorMessage, { code: failure.errorCode, statusCode: 500, details: { jobId: job.id } });
    }
    return jobView(job);
  }

  return {
    /** Check the current data without starting a job. Locked seats of the active plan count, as they would in a job. */
    async checkFeasibility(caller, eventId, input) {
      const event = await access.requireEvent(caller, eventId);
      assertNoIssues('The feasibility request is not valid.', [...unknownFieldIssues(input, ['preserveLocked']), ...booleanIssues(input, ['preserveLocked'])]);
      const { preserveLocked = true } = input;
      const [snapshot, baselineAssignments] = await Promise.all([
        events.loadSnapshot(eventId),
        preserveLocked && event.activePlanId ? plans.getAssignments(event.activePlanId) : [],
      ]);
      if (!snapshot) throw eventNotFound(eventId);
      return { inputDataVersion: snapshot.event.dataVersion, report: checkFeasibility({ snapshot, baselineAssignments }) };
    },

    /** Compute a new plan from scratch. */
    startOptimization: async (caller, eventId, input) => startJob(caller, eventId, parseOptimizationRequest(input, { canChooseBaseline: false })),

    /** Adapt an existing plan to the current data, by default with as few changes as possible. */
    startReoptimization: async (caller, eventId, input) => startJob(caller, eventId, parseOptimizationRequest(input, { canChooseBaseline: true })),

    async getJob(caller, eventId, jobId) {
      await access.requireEvent(caller, eventId);
      return jobView(await requireEntity(JOB_KIND, jobs, eventId, jobId));
    },

    /** @param {{ limit: number, cursor?: string }} page  Newest jobs first. */
    async listJobs(caller, eventId, page) {
      await access.requireEvent(caller, eventId);
      const { items, nextCursor } = await jobs.listNewestFirst(eventId, page);
      return { jobs: items.map(jobView), nextCursor };
    },
  };
}
