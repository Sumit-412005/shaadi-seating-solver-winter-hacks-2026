/** Feasibility, optimization jobs and their outcomes (`FR-08`..`FR-10`, `AC-01`..`AC-03`). */
import { DEFAULT_WEIGHTS, createOptimizationJob, derivePlanIdFromJobId } from '@shaadi/domain';
import { optimizeSeating, reoptimizeSeating } from '@shaadi/optimizer';
import { validatePlan } from '@shaadi/validator';
import { describe, expect, test } from 'vitest';
import { expectExplained } from '../../../optimizer/test/helpers/explanations.js';
import { createApi } from '../../src/app.js';
import { BUDGET_MAXIMA } from '../../src/config.js';
import { createLocalClient } from '../../src/local/httpEvent.js';
import { FAST_BUDGET, WEDDING, createTestBackend, createWorld } from '../helpers/backend.js';

const guests = (n, fields = {}, prefix = 'p') => Array.from({ length: n }, (_, i) => ({ externalId: `${prefix}${i}`, firstName: `${prefix}${i}`, rsvpStatus: 'CONFIRMED', ...fields }));
const tables = (...specs) => specs.map((fields, i) => ({ externalId: `t${i}`, label: `Table ${i}`, ...fields }));

/** `AC-02`: the four cases of the requirements, with the check and the deficit that prove them. */
const INFEASIBLE_CASES = [
  ['12 wheelchair users, 8 wheelchair seats', { guests: guests(12, { requiresWheelchair: true }), tables: tables(...Array(4).fill({ capacity: 10, wheelchairSlots: 2 })) }, 'F2', 4],
  ['25 guests who need warmth, 20 warm seats', { guests: guests(25, { requiresWarmSeating: true }), tables: tables({ capacity: 20, zone: 'WARM' }, { capacity: 20 }) }, 'F3', 5],
  [
    '3 guests who need a warm wheelchair seat, 2 such seats',
    { guests: guests(3, { requiresWheelchair: true, requiresWarmSeating: true }), tables: tables({ capacity: 10, wheelchairSlots: 2, zone: 'WARM' }, { capacity: 10, wheelchairSlots: 8 }) },
    'F4',
    1,
  ],
  ['405 guests, 400 seats', { guests: guests(405), tables: tables(...Array(20).fill({ capacity: 20 })) }, 'F1', 5],
];

describe('the outcome of a job', () => {
  test('SUCCEEDED: a complete, valid and explained plan that waits as a DRAFT', async () => {
    const { runJob, getPlan, getEvent, history, snapshot, backend } = await createWorld();
    const { dataVersion } = await getEvent();
    const job = await runJob('optimize', { seed: 5 });
    expect(job).toMatchObject({ mode: 'FULL', status: 'SUCCEEDED', baselinePlanId: null, errorCode: null, errorMessage: null, feasibilityReport: { outcome: 'FEASIBLE' }, inputDataVersion: dataVersion });
    const { queuedAt, startedAt, finishedAt, computeMs } = job.timings;
    expect([queuedAt, startedAt, finishedAt]).toEqual([queuedAt, startedAt, finishedAt].sort());
    expect(computeMs).toBeGreaterThanOrEqual(0);

    const { plan, assignments } = await getPlan(job.resultPlanId);
    expect(plan).toMatchObject({ id: job.id.replace('job_', 'pln_'), jobId: job.id, planNumber: 1, status: 'DRAFT', sourceMode: 'FULL', parentPlanId: null, inputDataVersion: dataVersion, isStale: false, expectedAssignmentCount: 10 });
    expect(plan.validationSummary).toEqual({ isValid: true, violationCount: 0, confirmedCount: 10, seatedCount: 10, validatedAtDataVersion: dataVersion });
    const data = await snapshot();
    const result = validatePlan({ snapshot: data, assignments, mode: 'FULL', weights: plan.scoreBreakdown.weights });
    expect(result.violations).toEqual([]);
    expect(plan.scoreBreakdown.total).toBeCloseTo(result.scoreBreakdown.total, 10);
    expectExplained({ snapshot: data, assignments });
    expect((await getEvent()).activePlanId).toBeNull();
    expect((await history()).map((e) => e.action)).toEqual(['PLAN_GENERATED', 'DATA_IMPORTED']);
    expect(backend.logs.some((l) => l.level === 'error')).toBe(false);
  });

  test('the stored plan is exactly what the optimizer returned, with every explanation', async () => {
    const results = [];
    const remember = (optimize) => (input) => {
      results.push(optimize(input));
      return results.at(-1);
    };
    const backend = createTestBackend({ optimizer: { optimizeSeating: remember(optimizeSeating), reoptimizeSeating: remember(reoptimizeSeating) } });
    const { runJob, getPlan, activatePlan, setRsvp } = await createWorld({ backend });
    await activatePlan();
    await setRsvp({ g12: 'CONFIRMED', g6: 'DECLINED' });
    const job = await runJob('reoptimize');
    expect(results).toHaveLength(2);
    const { plan, assignments } = await getPlan(job.resultPlanId);
    const { planFields } = results[1];
    expect(assignments).toEqual(results[1].assignments);
    expect(assignments.every((a) => a.explanations.length > 0 && a.explanationSummary)).toBe(true);
    expect(plan).toMatchObject({ ...planFields, validationSummary: planFields.validationSummary });
  });

  test.each(INFEASIBLE_CASES)('AC-02: %s → INFEASIBLE, without a search and without a plan', async (_label, data, check, deficit) => {
    const neverCalled = () => {
      throw new Error('The optimizer must not run.');
    };
    const backend = createTestBackend({ optimizer: { optimizeSeating: neverCalled, reoptimizeSeating: neverCalled } });
    const { runJob, must, event, getEvent } = await createWorld({ backend, data });
    const { report } = await must(200, 'POST', `${event}/feasibility`);
    for (const { outcome, blockers } of [report, (await runJob('optimize', { activateOnSuccess: true })).feasibilityReport]) {
      expect(outcome).toBe('INFEASIBLE');
      expect(blockers).toContainEqual(expect.objectContaining({ check, deficit }));
    }
    const { jobs } = await must(200, 'GET', `${event}/jobs`);
    expect(jobs).toMatchObject([{ status: 'INFEASIBLE', resultPlanId: null, errorCode: null }]);
    expect(await must(200, 'GET', `${event}/plans`)).toEqual({ plans: [], nextCursor: null });
    expect((await getEvent()).activePlanId).toBeNull();
  });

  test('AC-03: a failed search is NO_SOLUTION_FOUND with the guests it could not seat, never INFEASIBLE', async () => {
    // Five guests who all avoid each other except for neighbours: an odd ring needs three tables, and there
    // are two. No clique has more than two guests, so the checks find no proof.
    const ring = [0, 1, 2, 3, 4];
    const data = {
      guests: guests(5),
      tables: tables({ capacity: 5 }, { capacity: 5 }),
      relationships: ring.map((i) => ({ guestExternalIdA: `p${i}`, guestExternalIdB: `p${(i + 1) % 5}`, type: 'CONFLICT' })),
    };
    const { runJob, must, event } = await createWorld({ data });
    expect((await must(200, 'POST', `${event}/feasibility`)).report.outcome).toBe('FEASIBLE');
    const job = await runJob('optimize', { activateOnSuccess: true });
    expect(job).toMatchObject({ status: 'NO_SOLUTION_FOUND', resultPlanId: null, errorCode: null, feasibilityReport: { outcome: 'FEASIBLE' } });
    expect(job.diagnostics.unplacedGuestIds.length).toBeGreaterThan(0);
    expect(job.diagnostics).toMatchObject({ searchCompleted: true, suggestion: expect.any(String) });
    expect((await must(200, 'GET', `${event}/plans?status=STAGING`)).plans).toEqual([]);
  });

  test('INVALID_INPUT: stored data that breaks a rule is named, and nothing is computed', async () => {
    const { backend, runJob, must, event, eventId, id } = await createWorld();
    // No API call can do this; it stands for data that was changed by other means.
    const friendship = await backend.repositories.relationships.get(eventId, id.relationship('g8', 'g9'));
    await backend.repositories.imports.writeEntities('RELATIONSHIP', [{ ...friendship, type: 'ENEMY' }]);
    expect((await must(200, 'POST', `${event}/feasibility`)).report).toMatchObject({ outcome: 'INVALID_INPUT' });
    const job = await runJob('optimize');
    expect(job).toMatchObject({ status: 'INVALID_INPUT', resultPlanId: null, feasibilityReport: { outcome: 'INVALID_INPUT' } });
    expect(job.feasibilityReport.inputErrors.length).toBeGreaterThan(0);
  });

  test('FAILED: a workflow that cannot be started', async () => {
    const backend = createTestBackend();
    const world = await createWorld({ backend });
    const api = createApi({
      repositories: backend.repositories,
      workflow: { start: () => Promise.reject(new Error('AccessDenied: arn:aws:states:eu-west-1:123456789012')) },
      cleanup: { request: async () => {} },
      logger: { info() {}, warn() {}, error() {}, debug() {} },
    });
    const { status, body } = await createLocalClient(api, { sub: 'planner' })('POST', `${world.event}/optimize`, {});
    expect(status).toBe(500);
    expect(body.error).toMatchObject({ code: 'WORKFLOW_START_FAILED', details: [{ jobId: expect.stringMatching(/^job_/) }] });
    expect(JSON.stringify(body)).not.toContain('AccessDenied');
    const { job } = await world.must(200, 'GET', `${world.event}/jobs/${body.error.details[0].jobId}`);
    expect(job).toMatchObject({ status: 'FAILED', errorCode: 'WORKFLOW_START_FAILED', errorMessage: body.error.message, timings: { finishedAt: expect.any(String) } });
  });

  test('FAILED: an optimizer that breaks, without its error text', async () => {
    const broken = () => {
      throw new Error('Out of memory near Asha Sharma');
    };
    const backend = createTestBackend({ optimizer: { optimizeSeating: broken, reoptimizeSeating: broken } });
    const { runJob } = await createWorld({ backend });
    const job = await runJob('optimize');
    expect(job).toMatchObject({ status: 'FAILED', errorCode: 'WORKFLOW_TASK_FAILED', resultPlanId: null });
    expect(JSON.stringify(job)).not.toContain('Out of memory');
    expect(backend.logs.some((l) => l.errorMessage?.includes('Out of memory'))).toBe(true);
  });
});

describe('the feasibility check', () => {
  const STRESS = {
    guests: [...guests(2, { requiresWheelchair: true, requiresWarmSeating: false }, 'w'), ...guests(6)],
    tables: tables({ capacity: 10, wheelchairSlots: 1, zone: 'NEUTRAL' }),
  };
  const check = async ({ must, event }) => {
    const { inputDataVersion, report } = await must(200, 'POST', `${event}/feasibility`);
    return { inputDataVersion, outcome: report.outcome, needed: Object.fromEntries(report.checks.slice(0, 5).map((c) => [c.check, c.required])), failed: report.blockers.map((b) => b.check) };
  };

  test('a missing wheelchair seat is not reported as a missing warm seat, neither by the check nor by a job', async () => {
    const world = await createWorld({ data: STRESS });
    expect(await check(world)).toMatchObject({ outcome: 'INFEASIBLE', needed: { F1: 8, F2: 2, F3: 0, F4: 0, F5: 0 }, failed: ['F2'] });
    const job = await world.runJob('optimize');
    expect(job).toMatchObject({ status: 'INFEASIBLE', resultPlanId: null, feasibilityReport: { blockers: [{ check: 'F2', required: 2, available: 1, deficit: 1 }] } });
  });

  test('every check uses the data as they are stored now', async () => {
    const world = await createWorld({ data: STRESS });
    const { must, event, id, getGuest } = world;
    const first = await check(world);

    await must(200, 'PATCH', `${event}/guests/${id.guest('w0')}`, { version: 1, requiresWarmSeating: true });
    expect(await check(world)).toEqual({ inputDataVersion: first.inputDataVersion + 1, outcome: 'INFEASIBLE', needed: { F1: 8, F2: 2, F3: 1, F4: 1, F5: 1 }, failed: ['F2', 'F3', 'F4', 'F5', 'F7'] });

    await must(200, 'PATCH', `${event}/guests/${id.guest('w0')}`, { version: 2, requiresWarmSeating: false, preferredZone: 'WARM' });
    expect(await getGuest('w0')).toMatchObject({ requiresWheelchair: true, requiresWarmSeating: false, preferredZone: 'WARM' });
    expect(await check(world)).toEqual({ ...first, inputDataVersion: first.inputDataVersion + 2 });

    await must(200, 'PATCH', `${event}/tables/${id.table('t0')}`, { version: 1, wheelchairSlots: 2 });
    expect(await check(world)).toMatchObject({ outcome: 'FEASIBLE', failed: [] });
  });

  test('an event is not influenced by the guests of another one', async () => {
    const backend = createTestBackend();
    const stress = await createWorld({ backend, data: STRESS });
    const before = await check(stress);
    const other = await createWorld({ backend, data: { guests: guests(3, { requiresWheelchair: true, requiresWarmSeating: true }, 'w'), tables: tables({ capacity: 5, wheelchairSlots: 3, zone: 'WARM' }) } });
    expect(await check(stress)).toEqual(before);
    expect(await check(other)).toMatchObject({ outcome: 'FEASIBLE', needed: { F1: 3, F2: 3, F3: 3, F4: 3, F5: 3 }, failed: [] });
  });
});

describe('the options of a job', () => {
  test('come from the event, and the request overrides single values', async () => {
    const { must, event } = await createWorld({ event: { optimizerDefaults: { seed: 99, budget: FAST_BUDGET, weights: { FULL: { 'SP-01': 7 }, INCREMENTAL: { 'SP-05': 50 } } } } });
    const options = async (kind, body) => (await must(202, 'POST', `${event}/${kind}`, body)).job.options;
    expect(await options('optimize', {})).toEqual({ seed: 99, budget: FAST_BUDGET, weights: { ...DEFAULT_WEIGHTS.FULL, 'SP-01': 7 }, preserveLocked: true, activateOnSuccess: false });
    expect(await options('optimize', { seed: 0, weights: { 'SP-02': 0 }, budget: { restarts: 2, iterationsPerRestart: 10 ** 9 }, preserveLocked: false })).toEqual({
      seed: 0,
      budget: { ...FAST_BUDGET, restarts: 2, iterationsPerRestart: BUDGET_MAXIMA.iterationsPerRestart },
      weights: { ...DEFAULT_WEIGHTS.FULL, 'SP-01': 7, 'SP-02': 0 },
      preserveLocked: false,
      activateOnSuccess: false,
    });
  });

  test('the same data, seed and budget give the same seats', async () => {
    const { runJob, getPlan } = await createWorld();
    const seats = async (options) => (await getPlan((await runJob('optimize', options)).resultPlanId)).assignments.map((a) => [a.guestId, a.tableId, a.seatNumber]);
    expect(await seats({ seed: 11 })).toEqual(await seats({ seed: 11 }));
  });

  test.each([
    ['optimize', { mode: 'INCREMENTAL' }, 'UNKNOWN_FIELD'],
    ['optimize', { safetyTimeoutMs: 1 }, 'UNKNOWN_FIELD'],
    ['optimize', { seed: 4294967296 }, 'INVALID_SEED'],
    ['optimize', { budget: { restarts: 1.5 } }, 'INVALID_BUDGET'],
    ['optimize', { budget: 5 }, 'INVALID_BUDGET'],
    ['optimize', { weights: { 'SP-01': -1 } }, 'INVALID_WEIGHT_VALUE'],
    ['optimize', { activateOnSuccess: 'yes' }, 'INVALID_BOOLEAN'],
    ['reoptimize', { mode: 'QUICK' }, 'INVALID_ENUM'],
    ['reoptimize', { baselinePlanId: 7 }, 'INVALID_ID'],
    ['reoptimize', {}, 'BASELINE_REQUIRED'],
    ['reoptimize', { baselinePlanId: 'pln_00000000000000000000000000' }, 'UNKNOWN_PLAN_REFERENCE'],
    ['feasibility', { seed: 1 }, 'UNKNOWN_FIELD'],
  ])('%s with %o is refused: %s', async (kind, body, code) => {
    const { refused, event } = await createWorld();
    expect((await refused(422, 'INPUT_INVALID', 'POST', `${event}/${kind}`, body)).details).toMatchObject([{ code }]);
  });
});

describe('the baseline', () => {
  test('is the active plan unless the request names another one', async () => {
    const { runJob, activatePlan, must, event } = await createWorld();
    expect((await runJob('reoptimize', { mode: 'FULL' })).baselinePlanId).toBeNull();
    const first = await activatePlan();
    const second = await activatePlan('optimize', { seed: 3 });
    expect((await must(200, 'GET', `${event}/plans/${second.plan.id}`)).plan).toMatchObject({ parentPlanId: first.plan.id, diffSummary: { added: 0, removed: 0 } });
    expect((await runJob('reoptimize')).baselinePlanId).toBe(second.plan.id);
    const named = await runJob('reoptimize', { baselinePlanId: first.plan.id });
    expect(named).toMatchObject({ mode: 'INCREMENTAL', baselinePlanId: first.plan.id, status: 'SUCCEEDED' });
  });

  test('a plan without verified seats cannot be one', async () => {
    const { backend, refused, event, eventId } = await createWorld();
    const { plan } = await rejectedPlan(backend, eventId);
    expect((await refused(422, 'INPUT_INVALID', 'POST', `${event}/reoptimize`, { baselinePlanId: plan.id })).details).toMatchObject([{ code: 'BASELINE_NOT_USABLE' }]);
  });

  test('locked seats stay, unless the request opens them', async () => {
    const { runJob, activatePlan, must, event, id, getPlan } = await createWorld();
    const { plan, assignments } = await activatePlan();
    const seat = assignments.find((a) => a.guestId === id.guest('g10'));
    await must(200, 'POST', `${event}/plans/${plan.id}/adjustments`, { type: 'TOGGLE_LOCK', guestId: seat.guestId, planVersion: plan.version });
    for (const seed of [1, 2, 3]) {
      const after = (await getPlan((await runJob('optimize', { seed })).resultPlanId)).assignments.find((a) => a.guestId === seat.guestId);
      expect(after).toMatchObject({ tableId: seat.tableId, seatNumber: seat.seatNumber, isLocked: true });
    }
    const open = (await getPlan((await runJob('optimize', { preserveLocked: false })).resultPlanId)).assignments;
    expect(open.some((a) => a.isLocked)).toBe(false);
  });

  test('a lock that the new data makes impossible is opened, with a warning on the job', async () => {
    const { runJob, activatePlan, must, event, id, setRsvp, getPlan } = await createWorld();
    const { plan } = await activatePlan();
    await must(200, 'POST', `${event}/plans/${plan.id}/adjustments`, { type: 'TOGGLE_LOCK', guestId: id.guest('g10'), planVersion: plan.version });
    await setRsvp({ g10: 'DECLINED' });
    const job = await runJob('reoptimize');
    expect(job.status).toBe('SUCCEEDED');
    expect(job.diagnostics.warnings).toContainEqual(expect.objectContaining({ code: 'LOCKED_ASSIGNMENT_UNLOCKED', guestId: id.guest('g10') }));
    expect((await getPlan(job.resultPlanId)).plan.diffSummary.unlockedDueToInvalidity).toEqual([id.guest('g10')]);
  });
});

test('locked seats count in the feasibility check, unless the request leaves them out', async () => {
  // Four seats, two of them for wheelchairs. The locked guest without a wheelchair takes one of those.
  const data = { guests: [...guests(2, { requiresWheelchair: true }, 'w'), ...guests(1)], tables: tables({ capacity: 4, wheelchairSlots: 2 }) };
  const { activatePlan, must, event, id } = await createWorld({ data: { ...data, guests: [{ ...data.guests[0], rsvpStatus: 'PENDING' }, ...data.guests.slice(1)] } });
  const { plan, assignments } = await activatePlan();
  const freeWheelchairSeat = [1, 2].find((seat) => !assignments.some((a) => a.seatNumber === seat));
  const adjust = (body, planVersion) => must(200, 'POST', `${event}/plans/${plan.id}/adjustments`, { ...body, planVersion });
  await adjust({ type: 'MOVE', guestId: id.guest('p0'), toTableId: id.table('t0'), toSeatNumber: freeWheelchairSeat }, 1);
  await adjust({ type: 'TOGGLE_LOCK', guestId: id.guest('p0') }, 2);
  await must(200, 'PATCH', `${event}/guests/${id.guest('w0')}`, { version: 1, rsvpStatus: 'CONFIRMED' });
  expect((await must(200, 'POST', `${event}/feasibility`)).report.outcome).toBe('INFEASIBLE');
  expect((await must(200, 'POST', `${event}/feasibility`, { preserveLocked: false })).report.outcome).toBe('FEASIBLE');
});

test('jobs are listed newest first, in pages', async () => {
  const { must, runJob, event, refused } = await createWorld();
  const ids = [];
  for (let seed = 1; seed <= 3; seed++) ids.unshift((await runJob('optimize', { seed })).id);
  const first = await must(200, 'GET', `${event}/jobs?limit=2`);
  const second = await must(200, 'GET', `${event}/jobs?limit=2&cursor=${encodeURIComponent(first.nextCursor)}`);
  expect([...first.jobs, ...second.jobs].map((j) => j.id)).toEqual(ids);
  expect(second.nextCursor).toBeNull();
  await refused(404, 'NOT_FOUND', 'GET', `${event}/jobs/job_00000000000000000000000000`);
});

test('an event without confirmed guests gets a valid empty plan', async () => {
  const { runJob, getPlan } = await createWorld({ data: { ...WEDDING, guests: WEDDING.guests.map((g) => ({ ...g, rsvpStatus: 'PENDING' })) } });
  const job = await runJob('optimize', { activateOnSuccess: true });
  expect(job.status).toBe('SUCCEEDED');
  expect(job.feasibilityReport.warnings.map((w) => w.code)).toContain('NO_CONFIRMED_GUESTS');
  expect(await getPlan(job.resultPlanId)).toMatchObject({ plan: { status: 'ACTIVE', expectedAssignmentCount: 0 }, assignments: [] });
});

/** A plan whose verification failed: a seat got lost between writing and verifying. */
async function rejectedPlan(backend, eventId) {
  const job = createOptimizationJob({ id: backend.newId('job'), eventId, ownerId: 'planner', options: { budget: FAST_BUDGET } });
  const { jobs, plans } = backend.repositories;
  await jobs.create(job);
  const input = { eventId, jobId: job.id };
  await backend.tasks.loadAndCheckFeasibility(input);
  await backend.tasks.optimizeAndStagePlan(input);
  const planId = derivePlanIdFromJobId(job.id);
  await plans.stageAssignments(planId, (await plans.getAssignments(planId)).slice(1));
  await backend.tasks.verifyStagedPlan(input);
  return { job, plan: await plans.get(eventId, planId) };
}
