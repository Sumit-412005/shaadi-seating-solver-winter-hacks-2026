/**
 * The optimization workflow when something goes wrong: repeated tasks, lost seats, data that changes during
 * the run (`AC-08`, `ADR-008`, `ARCHITECTURE.md` §10.1, §11.3). What an ordinary job does is tested through
 * the API, in `api/optimization.test.js`.
 */
import { createOptimizationJob, derivePlanIdFromJobId } from '@shaadi/domain';
import { beforeEach, describe, expect, test } from 'vitest';
import { runOptimizationWorkflow } from '../../src/local/localWorkflow.js';
import { FAST_BUDGET, createWorld, seatOf } from '../helpers/backend.js';

const NOW = '2026-12-18T12:00:00.000Z';

let world;
let repositories;
let active;

beforeEach(async () => {
  world = await createWorld();
  ({ repositories } = world.backend);
  active = await world.activatePlan();
});

const activePlan = () => world.must(200, 'GET', `${world.event}/plans/active`);
const getJob = async ({ jobId }) => (await world.must(200, 'GET', `${world.event}/jobs/${jobId}`)).job;
const actions = async () => (await world.history()).map((entry) => entry.action);

/** A stored job that nobody works on yet. */
async function queuedJob({ mode = 'INCREMENTAL', ...options } = {}) {
  const job = createOptimizationJob({ id: world.backend.newId('job'), eventId: world.eventId, ownerId: 'planner', mode, baselinePlanId: active.plan.id, options: { budget: FAST_BUDGET, ...options } });
  await repositories.jobs.create(job);
  return { eventId: world.eventId, jobId: job.id };
}

/**
 * Work on a job with the local workflow, while something else happens right before some of its tasks.
 * @param {{ eventId: string, jobId: string }} input
 * @param {Record<string, () => Promise<unknown>>} [before]  By task name.
 */
function runWorkflow(input, before = {}) {
  const tasks = Object.entries(world.backend.tasks).map(([name, task]) => [
    name,
    async (taskInput) => {
      await before[name]?.();
      return task(taskInput);
    },
  ]);
  return runOptimizationWorkflow(Object.fromEntries(tasks), input, { sleep: async () => {} });
}

/** Change the stored seats of a plan behind the back of the workflow. */
const damage = (planId, change) => async () => repositories.plans.stageAssignments(planId, change(await repositories.plans.getAssignments(planId)));

describe('a task that runs twice', () => {
  test('has the same result and does its work once', async () => {
    const { tasks } = world.backend;
    const input = await queuedJob({ activateOnSuccess: true });
    let state = input;
    for (const name of ['loadAndCheckFeasibility', 'optimizeAndStagePlan', 'verifyStagedPlan', 'finalizeJob']) {
      const [first, second] = [await tasks[name](state), await tasks[name](state)];
      expect(second, name).toEqual(first);
      state = { ...state, ...first };
    }
    expect(state).toMatchObject({ check: 'FEASIBLE', solve: 'STAGED', assignmentCount: 10, verify: 'VERIFIED', status: 'SUCCEEDED' });

    const { plans } = await world.must(200, 'GET', `${world.event}/plans`);
    expect(plans.map((p) => [p.planNumber, p.status])).toEqual([[2, 'ACTIVE'], [1, 'ARCHIVED']]);
    expect((await activePlan()).assignments).toHaveLength(10);
    expect(await actions()).toEqual(['PLAN_ACTIVATED', 'PLAN_REOPTIMIZED', 'PLAN_ACTIVATED', 'PLAN_GENERATED', 'DATA_IMPORTED']);
  });

  test('cannot change a plan that has been verified since', async () => {
    const { tasks } = world.backend;
    const input = await queuedJob();
    const planId = derivePlanIdFromJobId(input.jobId);
    await tasks.loadAndCheckFeasibility(input);
    await tasks.optimizeAndStagePlan(input);
    await tasks.verifyStagedPlan(input);
    const verified = await world.getPlan(planId);
    await expect(tasks.optimizeAndStagePlan(input)).rejects.toMatchObject({ code: 'JOB_STATUS_CONFLICT' });
    await expect(tasks.loadAndCheckFeasibility(input)).rejects.toMatchObject({ code: 'JOB_STATUS_CONFLICT' });
    expect(await world.getPlan(planId)).toEqual(verified);
  });

  test('does not touch a finished job, also when it reports a failure too late', async () => {
    const { tasks } = world.backend;
    const input = await queuedJob({ activateOnSuccess: true });
    await runWorkflow(input);
    const [job, plan] = [await getJob(input), await activePlan()];
    expect(await tasks.finalizeJob({ ...input, check: 'INFEASIBLE' })).toEqual({ status: 'SUCCEEDED' });
    expect(await tasks.markJobFailed({ ...input, error: { Error: 'States.Timeout' } })).toEqual({ status: 'SUCCEEDED' });
    expect([await getJob(input), await activePlan()]).toEqual([job, plan]);
  });
});

/** g9 and g10 have no needs and no conflicts, so a wrong seat is the only thing that is wrong. */
const giveSeat = (seats, externalId, { tableId, seatNumber }) => seats.map((seat) => (seat.guestId === world.id.guest(externalId) ? { ...seat, tableId, seatNumber } : seat));

describe('seats that are lost on the way', () => {
  /** Accept the assignments of new plans only from the given batch on; without a number, never. */
  const loseBatches = (count = Infinity) => {
    let batches = 0;
    world.backend.faults.batchWrite = (batchWrite, requests) => (++batches > count ? batchWrite(requests) : Promise.reject(new Error('Throughput exceeded')));
  };

  test('are written by the next try of the same task', async () => {
    const input = await queuedJob();
    loseBatches(2);
    expect(await runWorkflow(input)).toEqual({ status: 'SUCCEEDED' });
    const { plan, assignments } = await world.getPlan((await getJob(input)).resultPlanId);
    expect(plan).toMatchObject({ status: 'DRAFT', planNumber: 2, expectedAssignmentCount: 10 });
    expect(assignments).toHaveLength(10);
    expect(world.backend.logs.filter((l) => l.errorName === 'PartialWriteError')).toHaveLength(2);
  });

  test('AC-08: if that does not help, the job fails, the plan is abandoned and the active plan stays', async () => {
    await world.setRsvp({ g12: 'CONFIRMED' });
    const before = await activePlan();
    const input = await queuedJob({ activateOnSuccess: true });
    loseBatches();
    expect(await runWorkflow(input)).toEqual({ status: 'FAILED' });
    expect(await getJob(input)).toMatchObject({ errorCode: 'WORKFLOW_TASK_FAILED', resultPlanId: null, timings: { finishedAt: expect.any(String) } });
    expect(await activePlan()).toEqual(before);
    const planId = derivePlanIdFromJobId(input.jobId);
    expect((await world.getPlan(planId)).plan.status).toBe('ABANDONED');
    await world.refused(409, 'PLAN_NOT_ACTIVATABLE', 'POST', `${world.event}/plans/${planId}/activate`, { acceptStale: true, restoreArchived: true });
  });

  test.each([
    ['is missing', (seats) => seats.slice(1), { storedAssignments: 9, violationCounts: { 'HC-05': 1 } }],
    ['is there twice', (seats) => [...seats, { ...seats[0], guestId: world.id.guest('g12') }], { storedAssignments: 11, violationCounts: { 'HC-06': 1 } }],
    ['is taken by two guests', (seats) => giveSeat(seats, 'g9', seatOf(seats, world.id.guest('g10'))), { storedAssignments: 10, violationCounts: { 'HC-07': 1 } }],
    ['is at a table of another event', (seats) => giveSeat(seats, 'g9', { tableId: 'tbl_00000000000000000000000000', seatNumber: 1 }), { storedAssignments: 10 }],
  ])('a stored plan in which a seat %s is rejected', async (_label, change, verification) => {
    const input = await queuedJob({ activateOnSuccess: true });
    const planId = derivePlanIdFromJobId(input.jobId);
    expect(await runWorkflow(input, { verifyStagedPlan: damage(planId, change) })).toEqual({ status: 'FAILED' });
    const job = await getJob(input);
    expect(job).toMatchObject({ errorCode: 'VERIFICATION_FAILED', resultPlanId: null, diagnostics: { verification: { verify: 'INVALID', expectedAssignments: 10, ...verification } } });
    expect((await world.getPlan(planId)).plan.status).toBe('ABANDONED');
    expect(await activePlan()).toEqual(active);
    expect(await actions()).toEqual(['PLAN_ACTIVATED', 'PLAN_GENERATED', 'DATA_IMPORTED']);
  });

  test('a rejected plan stays rejected when the verification is repeated', async () => {
    const { tasks } = world.backend;
    const input = await queuedJob();
    await tasks.loadAndCheckFeasibility(input);
    await tasks.optimizeAndStagePlan(input);
    await world.setRsvp({ g9: 'DECLINED' });
    expect(await tasks.verifyStagedPlan(input)).toEqual({ verify: 'INPUT_CHANGED' });
    expect(await tasks.verifyStagedPlan(input)).toEqual({ verify: 'INPUT_CHANGED' });
  });
});

describe('event data that changes during the run', () => {
  test('before the search: the plan is made from the new data', async () => {
    const input = await queuedJob();
    await runWorkflow(input, { optimizeAndStagePlan: () => world.setRsvp({ g12: 'CONFIRMED' }) });
    const { plan, assignments } = await world.getPlan((await getJob(input)).resultPlanId);
    expect(plan).toMatchObject({ isStale: false, inputDataVersion: (await world.getEvent()).dataVersion });
    expect(assignments.map((a) => a.guestId)).toContain(world.id.guest('g12'));
  });

  test('before the search, so that no plan is possible any more: the job is INFEASIBLE, with the report of the optimizer', async () => {
    const input = await queuedJob();
    const needWheelchairSeats = async () => {
      for (const g of ['g2', 'g3', 'g4']) await world.must(200, 'PATCH', `${world.event}/guests/${world.id.guest(g)}`, { version: 1, requiresWheelchair: true });
    };
    expect(await runWorkflow(input, { optimizeAndStagePlan: needWheelchairSeats })).toEqual({ status: 'INFEASIBLE' });
    expect(await getJob(input)).toMatchObject({ resultPlanId: null, errorCode: null, feasibilityReport: { outcome: 'INFEASIBLE', blockers: [expect.objectContaining({ check: 'F2', deficit: 1 })] } });
  });

  test('a job says to which state of the data its report belongs, also without a plan', async () => {
    const { loadAndCheckFeasibility, optimizeAndStagePlan } = world.backend.tasks;
    const dataVersion = async () => (await world.getEvent()).dataVersion;
    const needWheelchairSeat = (guest) => world.must(200, 'PATCH', `${world.event}/guests/${world.id.guest(guest)}`, { version: 1, requiresWheelchair: true });
    const input = await queuedJob();
    expect(await getJob(input)).toMatchObject({ inputDataVersion: null, feasibilityReport: null });

    await loadAndCheckFeasibility(input);
    const checked = await dataVersion();
    expect(await getJob(input)).toMatchObject({ inputDataVersion: checked, feasibilityReport: { outcome: 'FEASIBLE' } });

    for (const guest of ['g2', 'g3', 'g4']) await needWheelchairSeat(guest);
    await optimizeAndStagePlan(input);
    expect(await getJob(input)).toMatchObject({ inputDataVersion: checked + 3, feasibilityReport: { outcome: 'INFEASIBLE' } });

    // Whatever happens to the event later, the job keeps the version of its report.
    await needWheelchairSeat('g5');
    expect(await runWorkflow(input)).toEqual({ status: 'FAILED' });
    expect([(await getJob(input)).inputDataVersion, await dataVersion()]).toEqual([checked + 3, checked + 4]);
  });

  test('so that the new plan breaks a rule: it is rejected, and the planner learns why', async () => {
    const input = await queuedJob({ activateOnSuccess: true });
    expect(await runWorkflow(input, { verifyStagedPlan: () => world.setRsvp({ g9: 'DECLINED' }) })).toEqual({ status: 'FAILED' });
    const job = await getJob(input);
    expect(job).toMatchObject({ errorCode: 'INPUT_CHANGED_DURING_RUN', errorMessage: expect.stringMatching(/event data changed/), resultPlanId: null });
    expect(job.diagnostics.verification).toMatchObject({ verify: 'INPUT_CHANGED', violationCounts: { 'HC-06': 1 } });
    expect((await activePlan()).plan.id).toBe(active.plan.id);
  });

  const changeNotes = () => world.must(200, 'PATCH', `${world.event}/guests/${world.id.guest('g9')}`, { version: 1, dietaryNotes: 'Vegan' });

  test.each([
    ['a harmless change, so the plan is valid but stale', { verifyStagedPlan: changeNotes }, 'PLAN_STALE'],
    ['a change after the verification that breaks a rule', { finalizeJob: () => world.setRsvp({ g9: 'DECLINED' }) }, 'HARD_CONSTRAINT_VIOLATION'],
  ])('%s: the job succeeds with a draft, and says why it was not activated', async (_label, before, code) => {
    const input = await queuedJob({ activateOnSuccess: true });
    expect(await runWorkflow(input, before)).toEqual({ status: 'SUCCEEDED' });
    const job = await getJob(input);
    expect(job.diagnostics.activation).toEqual({ activated: false, code, message: expect.any(String) });
    expect((await world.getPlan(job.resultPlanId)).plan).toMatchObject({ status: 'DRAFT', isStale: true });
    expect((await activePlan()).plan.id).toBe(active.plan.id);
    expect((await actions())[0]).toMatch(/^(PLAN_REOPTIMIZED|RSVP_UPDATED)$/);
  });

  test('a change between the checks of the activation and its transaction is noticed too', async () => {
    const { faults } = world.backend;
    const input = await queuedJob({ activateOnSuccess: true });
    const interfere = async () => {
      faults.transact = async (transact, list) => {
        delete faults.transact;
        await changeNotes();
        return transact(list);
      };
    };
    expect(await runWorkflow(input, { finalizeJob: interfere })).toEqual({ status: 'SUCCEEDED' });
    const job = await getJob(input);
    expect(job.diagnostics.activation).toMatchObject({ activated: false, code: 'VERSION_CONFLICT' });
    expect((await world.getPlan(job.resultPlanId)).plan.status).toBe('DRAFT');
    expect((await activePlan()).plan.id).toBe(active.plan.id);
  });

  test.each(['optimizeAndStagePlan', 'verifyStagedPlan', 'finalizeJob'])('the event is deleted before %s: nothing of it is left', async (task) => {
    const { backend, call, event } = world;
    const { table } = backend;
    const itemsBefore = table.size();
    const other = await createWorld({ backend });
    const itemsOfOther = table.size() - itemsBefore;
    const input = await queuedJob({ activateOnSuccess: true });
    expect(await runWorkflow(input, { [task]: deleteEvent })).toEqual({ status: 'FAILED' });
    expect((await call('GET', event)).status).toBe(404);
    expect(table.size()).toBe(itemsOfOther);
    expect((await other.snapshot()).guests).toHaveLength(13);
  });

  async function deleteEvent() {
    await repositories.events.markDeleting(world.eventId, { now: NOW });
    await world.backend.cleanupEvent({ eventId: world.eventId });
  }

  test('the event is deleted while the seats are being written: they are deleted too', async () => {
    const { backend, call, event } = world;
    const input = await queuedJob();
    let isDeleted = false;
    backend.faults.batchWrite = async (batchWrite, requests) => {
      if (!isDeleted && requests.some((request) => request.put)) {
        isDeleted = true;
        await deleteEvent();
      }
      return batchWrite(requests);
    };
    expect(await runWorkflow(input)).toEqual({ status: 'FAILED' });
    expect((await call('GET', event)).status).toBe(404);
    expect(backend.table.size()).toBe(0);
  });
});

describe('the end of a broken workflow', () => {
  test.each([
    [{ Error: 'States.Timeout', Cause: 'Lambda timed out' }, 'WORKFLOW_TIMEOUT'],
    [{ Error: 'States.TaskFailed', Cause: 'Guest Asha Sharma' }, 'WORKFLOW_TASK_FAILED'],
    [undefined, 'WORKFLOW_TASK_FAILED'],
  ])('%o is stored as %s, without its cause', async (error, errorCode) => {
    const { tasks } = world.backend;
    const input = await queuedJob();
    await tasks.loadAndCheckFeasibility(input);
    await tasks.optimizeAndStagePlan(input);
    expect(await tasks.markJobFailed({ ...input, error })).toEqual({ status: 'FAILED' });
    expect(await tasks.markJobFailed({ ...input, error })).toEqual({ status: 'FAILED' });
    const job = await getJob(input);
    expect(job).toMatchObject({ status: 'FAILED', errorCode, errorMessage: expect.any(String) });
    expect(JSON.stringify(job)).not.toContain('Asha');
    expect((await world.getPlan(derivePlanIdFromJobId(input.jobId))).plan.status).toBe('ABANDONED');
  });

  test('tasks refuse input without the IDs of an event and a job, and unknown jobs', async () => {
    const { tasks } = world.backend;
    const { eventId } = world;
    for (const input of [{}, { eventId }, { eventId, jobId: 'pln_00000000000000000000000000' }, { eventId: 7, jobId: 'job_00000000000000000000000000' }]) {
      for (const task of Object.values(tasks)) await expect(task(input)).rejects.toMatchObject({ name: 'InternalInvariantError' });
    }
    const unknown = { eventId, jobId: 'job_00000000000000000000000000', check: 'FEASIBLE', solve: 'STAGED', verify: 'VERIFIED' };
    for (const name of ['loadAndCheckFeasibility', 'optimizeAndStagePlan', 'verifyStagedPlan', 'finalizeJob']) {
      await expect(tasks[name](unknown), name).rejects.toMatchObject({ code: 'NOT_FOUND' });
    }
  });
});
