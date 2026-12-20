import { DomainError, EVENT_STATUS, JOB_STATUS, PLAN_STATUS, createSeatingPlan, derivePlanIdFromJobId, isTerminalJobStatus } from '@shaadi/domain';
import { checkFeasibility } from '@shaadi/validator';
import { capReport } from '../utils/capReport.js';
import { JOB_KIND, PLAN_KIND, entityNotFound, requireEntity } from './entities.js';
import { eventNotFound } from './eventAccess.js';
import { OPTIMIZER_ACTOR } from './historyEntries.js';
import { jobFailure } from './jobFailure.js';

const { QUEUED, VALIDATING, RUNNING, VERIFYING, SUCCEEDED, INVALID_INPUT, INFEASIBLE, NO_SOLUTION_FOUND, FAILED } = JOB_STATUS;

/** Results of `optimizeAndStagePlan` and `verifyStagedPlan` (`ARCHITECTURE.md` §11.3). */
const STAGED = 'STAGED';
const VERIFY = Object.freeze({ VERIFIED: 'VERIFIED', INPUT_CHANGED: 'INPUT_CHANGED', INVALID: 'INVALID' });

/**
 * The final status that follows from the results of the previous tasks. Only a proof from the feasibility
 * checks leads to `INFEASIBLE`; a failed search is `NO_SOLUTION_FOUND` (`AC-03`).
 * @returns {{ status: string, errorCode?: string }}
 */
function outcomeOf({ check, solve, verify }) {
  const outcome = [check, solve].find((result) => [INVALID_INPUT, INFEASIBLE, NO_SOLUTION_FOUND].includes(result));
  if (outcome) return { status: outcome };
  if (verify === VERIFY.VERIFIED) return { status: SUCCEEDED };
  return { status: FAILED, errorCode: verify === VERIFY.INPUT_CHANGED ? 'INPUT_CHANGED_DURING_RUN' : 'VERIFICATION_FAILED' };
}

/** Whether an error says that the event or the plan is not in the right state, and not that something broke. */
const isRefusal = (error) => error instanceof DomainError && error.statusCode < 500;

/**
 * The tasks of the optimization workflow (`ARCHITECTURE.md` §10.1, §11.3). Step Functions or
 * `local/localWorkflow.js` decides which one runs next.
 *
 * Every task can run twice: the workflow repeats a task whose answer got lost. Plan ID and assignment keys
 * are derived from the job, and each task accepts that its work is already done. Inputs and results are
 * IDs, counts and outcome codes (`AC-11`); everything else is in the database.
 *
 * @param {import('./index.js').ServiceContext} context
 */
export function createOptimizationWorkflow({ repositories, optimizer, planReview, planActivation, history, now, logger }) {
  const { events, plans, jobs } = repositories;

  /** What a job works on. It is read again in each task, so the plan is made from the latest data. */
  async function loadInput({ eventId, baselinePlanId }) {
    const [snapshot, baselinePlan, baselineAssignments] = await Promise.all([
      events.loadSnapshot(eventId),
      baselinePlanId ? plans.get(eventId, baselinePlanId) : null,
      baselinePlanId ? plans.getAssignments(baselinePlanId) : undefined,
    ]);
    if (snapshot?.event.status !== EVENT_STATUS.ACTIVE) throw eventNotFound(eventId);
    if (baselinePlanId && !baselinePlan) throw entityNotFound(PLAN_KIND, baselinePlanId);
    return { snapshot, baselinePlan, baselineAssignments };
  }

  /** Finish a job with the plan it made, and activate the plan if the planner asked for it. */
  async function finishWithPlan(job, finish) {
    const plan = await requireEntity(PLAN_KIND, plans, job.eventId, derivePlanIdFromJobId(job.id));
    const result = { changes: { resultPlanId: plan.id }, history: [history.planComputed(job, plan)] };
    if (!job.options.activateOnSuccess) return finish({ ...result, draftPlanId: plan.id });
    try {
      const prepared = await planActivation.prepare(plan, { actorId: OPTIMIZER_ACTOR });
      return await finish({ ...result, history: [...result.history, prepared.history], activation: prepared.activation });
    } catch (error) {
      if (!isRefusal(error)) throw error;
      // The plan itself is fine. The planner finds it as a draft, together with the reason.
      const activation = { activated: false, code: error.code, message: error.message };
      return finish({ ...result, changes: { ...result.changes, diagnostics: { ...job.diagnostics, activation } }, draftPlanId: plan.id });
    }
  }

  return {
    /** Check the event data before any computing time is spent on it. */
    async loadAndCheckFeasibility({ eventId, jobId }) {
      const job = await requireEntity(JOB_KIND, jobs, eventId, jobId);
      const timings = { ...job.timings, startedAt: job.timings.startedAt ?? now() };
      await jobs.advance(eventId, jobId, { from: [QUEUED, VALIDATING], to: VALIDATING, changes: { timings }, now: now() });
      const { snapshot, baselineAssignments = [] } = await loadInput(job);
      const report = checkFeasibility({ snapshot, baselineAssignments: job.options.preserveLocked ? baselineAssignments : [] });
      const inputDataVersion = snapshot.event.dataVersion;
      await jobs.advance(eventId, jobId, { from: [VALIDATING], to: VALIDATING, changes: { feasibilityReport: capReport(report), inputDataVersion }, now: now() });
      return { check: report.outcome, inputDataVersion };
    },

    /**
     * Compute the plan and store it as `STAGING`.
     * @throws {Error} `PartialWriteError` when not all seats could be written; the workflow then repeats the task.
     */
    async optimizeAndStagePlan({ eventId, jobId }) {
      const job = await jobs.advance(eventId, jobId, { from: [VALIDATING, RUNNING], to: RUNNING, now: now() });
      const { snapshot, baselinePlan, baselineAssignments } = await loadInput(job);
      const planId = derivePlanIdFromJobId(jobId);
      const { seed, weights, budget, preserveLocked } = job.options;
      const options = { seed, weights, budget, preserveLocked, planId, timestamp: now() };
      const result = baselinePlan
        ? optimizer.reoptimizeSeating({ snapshot, baselineAssignments, baselinePlan, mode: job.mode, options })
        : optimizer.optimizeSeating({ snapshot, mode: job.mode, options });
      const { iterations, terminationReason, computeMs } = result.solverRun;
      logger.info('Optimizer finished.', { eventId, jobId, planId, outcome: result.outcome, iterations, terminationReason, durationMs: Math.round(computeMs) });

      const isSolved = result.outcome === SUCCEEDED;
      if (isSolved) {
        const header = await plans.stageHeader(createSeatingPlan({ ...result.planFields, id: planId, jobId, eventId, createdAt: now() }));
        // A late repetition must not touch the seats of a plan that has been verified since.
        if (header.status === PLAN_STATUS.STAGING) await plans.stageAssignments(planId, result.assignments);
      }
      await jobs.advance(eventId, jobId, {
        from: [RUNNING],
        to: RUNNING,
        changes: {
          feasibilityReport: capReport(result.feasibility),
          inputDataVersion: snapshot.event.dataVersion,
          // Warnings name, for example, the locks that had to be opened because they are no longer valid.
          diagnostics: result.diagnostics || result.warnings.length > 0 ? capReport({ ...result.diagnostics, warnings: result.warnings }) : null,
          timings: { ...job.timings, computeMs: Math.round(computeMs) },
        },
        now: now(),
      });
      return isSolved ? { solve: STAGED, planId, assignmentCount: result.assignments.length } : { solve: result.outcome };
    },

    /**
     * Read the stored plan back and validate it against the data as it is now. Only a complete and valid
     * plan becomes a `DRAFT`; any other is `ABANDONED` and can never be activated (`ADR-008`).
     */
    async verifyStagedPlan({ eventId, jobId }) {
      const planId = derivePlanIdFromJobId(jobId);
      const job = await jobs.advance(eventId, jobId, { from: [RUNNING, VERIFYING], to: VERIFYING, now: now() });
      const plan = await plans.get(eventId, planId);
      if (plan?.status === PLAN_STATUS.DRAFT) return { verify: VERIFY.VERIFIED };
      // An earlier run of this task has rejected the plan and noted why.
      if (plan?.status !== PLAN_STATUS.STAGING) return { verify: job.diagnostics?.verification?.verify ?? VERIFY.INVALID };

      const { assignments, inputErrors, violationCounts, isComplete, isValid, isStale, validationSummary } = await planReview.reviewPlan(plan);
      if (isComplete && isValid) {
        await plans.promoteToDraft(plan, { validationSummary, now: now() });
        return { verify: VERIFY.VERIFIED };
      }
      const verify = isComplete && isStale ? VERIFY.INPUT_CHANGED : VERIFY.INVALID;
      const verification = { verify, expectedAssignments: plan.expectedAssignmentCount, storedAssignments: assignments.length, inputErrors, violationCounts };
      logger.warn('The staged plan was rejected.', { eventId, jobId, planId, verify });
      await jobs.advance(eventId, jobId, { from: [VERIFYING], to: VERIFYING, changes: { diagnostics: capReport({ ...job.diagnostics, verification }) }, now: now() });
      await plans.abandon(eventId, planId, { now: now() });
      return { verify };
    },

    /**
     * Give the job its final status, together with the history entry and, if requested, the activation.
     * @param {{ eventId: string, jobId: string, check: string, solve?: string, verify?: string }} input
     */
    async finalizeJob({ eventId, jobId, ...results }) {
      const job = await requireEntity(JOB_KIND, jobs, eventId, jobId);
      if (isTerminalJobStatus(job.status)) return { status: job.status };
      const { status, errorCode } = outcomeOf(results);
      const finishedAt = now();
      const finish = ({ changes, ...result } = {}) =>
        jobs.finish(eventId, jobId, {
          ...result,
          status,
          changes: { ...changes, ...(errorCode ? jobFailure(errorCode) : {}), timings: { ...job.timings, finishedAt } },
          now: finishedAt,
        });
      return { status: (status === SUCCEEDED ? await finishWithPlan(job, finish) : await finish()).status };
    },

    /**
     * End a job whose workflow broke off. The cause stays in the logs, because it can contain internals.
     * @param {{ eventId: string, jobId: string, error?: { Error?: string } }} input  `error` as Step Functions catches it.
     */
    async markJobFailed({ eventId, jobId, error }) {
      const planId = derivePlanIdFromJobId(jobId);
      await plans.abandon(eventId, planId, { now: now() });
      const job = await jobs.get(eventId, jobId);
      if (!job) {
        // The event was deleted during the run. Seats that were still written then belong to no plan.
        await plans.deleteAssignments(planId);
        return { status: FAILED };
      }
      const finishedAt = now();
      const failure = jobFailure(error?.Error === 'States.Timeout' ? 'WORKFLOW_TIMEOUT' : 'WORKFLOW_TASK_FAILED');
      const { status } = await jobs.finish(eventId, jobId, { status: FAILED, changes: { ...failure, timings: { ...job.timings, finishedAt } }, now: finishedAt });
      return { status };
    },
  };
}
