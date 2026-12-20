/**
 * One failed database call, at every possible position. Each scenario is run again and again: the first
 * time its first call fails, then its second, and so on until a run gets through without meeting the fault.
 *
 * A call can fail in two ways. Either the request never arrives, or it is carried out and the answer gets
 * lost, so the server cannot know that its change was made.
 */
import { validateEventSnapshot } from '@shaadi/domain';
import { validatePlan } from '@shaadi/validator';
import { describe, expect, test } from 'vitest';
import { createWorld, importId } from '../helpers/backend.js';

const TABLE_METHODS = ['get', 'query', 'count', 'write', 'transact', 'batchWrite'];
const FAULTS = [
  ['the request does not arrive', { isCarriedOut: false }],
  ['the answer gets lost', { isCarriedOut: true }],
];

/**
 * Let the n-th database call from now on fail.
 * @returns {() => boolean} Removes the fault, and tells whether a call has met it.
 */
function failOnCall({ faults }, n, { isCarriedOut }) {
  let calls = 0;
  for (const name of TABLE_METHODS) {
    faults[name] = async (method, ...args) => {
      calls += 1;
      if (calls !== n) return method(...args);
      if (isCarriedOut) await method(...args);
      throw new Error('Connection reset');
    };
  }
  return () => {
    for (const name of TABLE_METHODS) delete faults[name];
    return calls >= n;
  };
}

/**
 * @param {{
 *   fault: { isCarriedOut: boolean },
 *   prepare: () => Promise<object>,
 *   run: (prepared: object) => Promise<unknown>,
 *   check: (prepared: object, result: unknown, wasHit: boolean, n: number) => Promise<void>
 * }} scenario
 * @returns {Promise<number>} Number of database calls that the operation makes.
 */
async function atEveryCall({ fault, prepare, run, check }) {
  for (let n = 1; ; n++) {
    const prepared = await prepare();
    const removeFault = failOnCall(prepared.backend, n, fault);
    const result = await run(prepared);
    const wasHit = removeFault();
    await check(prepared, result, wasHit, n);
    if (!wasHit) return n - 1;
  }
}

/** Everything a planner can see: input data, plans with their seats, jobs and history. */
async function stateOf({ must, event, snapshot }) {
  const { plans } = await must(200, 'GET', `${event}/plans?limit=100`);
  return {
    data: await snapshot(),
    plans: await Promise.all(plans.map((plan) => must(200, 'GET', `${event}/plans/${plan.id}`))),
    history: (await must(200, 'GET', `${event}/history?limit=100`)).entries,
  };
}

/** What must hold whatever has happened: valid input data, one active plan at most, and complete plans. */
function expectConsistent({ data, plans }) {
  expect(validateEventSnapshot(data).errors).toEqual([]);
  const active = plans.filter(({ plan }) => plan.status === 'ACTIVE');
  expect(active.map(({ plan }) => plan.id)).toEqual(data.event.activePlanId ? [data.event.activePlanId] : []);
  for (const { plan, assignments } of plans) {
    if (['STAGING', 'ABANDONED'].includes(plan.status)) expect(assignments).toBeNull();
    else expect(assignments).toHaveLength(plan.expectedAssignmentCount);
  }
}

const worldWithPlans = async () => {
  const world = await createWorld();
  const active = await world.activatePlan();
  return { ...world, active, before: await stateOf(world) };
};

describe.each(FAULTS)('when %s', (_label, fault) => {
  test('AC-08: a job always comes to an end, and the active plan is either the old one or a complete and valid new one', async () => {
    const outcomes = { SUCCEEDED: 0, FAILED: 0 };
    const calls = await atEveryCall({
      fault,
      prepare: async () => {
        const world = await createWorld();
        await world.activatePlan();
        await world.setRsvp({ g12: 'CONFIRMED', g7: 'DECLINED' });
        const { job } = await world.must(202, 'POST', `${world.event}/feasibility`.replace('feasibility', 'reoptimize'), { activateOnSuccess: true, seed: 4 });
        // The job runs in the background as soon as this function has returned.
        return { ...world, jobId: job.id, before: (await world.getEvent()).activePlanId };
      },
      run: ({ backend }) => backend.idle(),
      check: async (world, _result, wasHit, n) => {
        const { job } = await world.must(200, 'GET', `${world.event}/jobs/${world.jobId}`);
        expect(Object.keys(outcomes), `call ${n}`).toContain(job.status);
        outcomes[job.status] += 1;
        if (!wasHit) expect(job.status).toBe('SUCCEEDED');

        const state = await stateOf(world);
        expectConsistent(state);
        expect(state.plans.map(({ plan }) => plan.status)).not.toContain('STAGING');
        const { plan, assignments } = state.plans.find((p) => p.plan.status === 'ACTIVE');
        const generated = state.history.filter((entry) => entry.action === 'PLAN_REOPTIMIZED');
        if (job.status === 'SUCCEEDED') {
          expect(job.resultPlanId, `call ${n}`).toBe(plan.id);
          expect(validatePlan({ snapshot: state.data, assignments, mode: 'INCREMENTAL' }).violations).toEqual([]);
          expect(generated).toHaveLength(1);
        } else {
          expect(plan.id, `call ${n}`).toBe(world.before);
          expect(job).toMatchObject({ resultPlanId: null, errorCode: 'WORKFLOW_TASK_FAILED' });
          expect(generated).toHaveLength(0);
        }
      },
    });
    expect(calls).toBeGreaterThan(20);
    expect(outcomes.FAILED).toBeGreaterThan(10);
  });

  /** Operations that are one transaction. Each gets a world with an active plan and a newer draft. */
  const OPERATIONS = {
    'an RSVP batch': async ({ call, event, id }) =>
      call('POST', `${event}/guests/rsvp`, { updates: [['g5', 'DECLINED', 1], ['g11', 'CONFIRMED', 1], ['g12', 'CONFIRMED', 1]].map(([g, rsvpStatus, version]) => ({ guestId: id.guest(g), rsvpStatus, version })) }),
    'a change of family members': ({ call, event, id }) =>
      call('POST', `${event}/families/${id.family('patel')}/members`, { add: [{ guestId: id.guest('g10'), version: 1 }], remove: [{ guestId: id.guest('g5'), version: 1 }] }),
    'deleting a family': ({ call, event, id }) => call('DELETE', `${event}/families/${id.family('sharma')}`),
    'deleting a guest with relationships': ({ call, event, id }) => call('DELETE', `${event}/guests/${id.guest('g8')}`),
    'a swap of two seats': ({ call, event, id, active }) =>
      call('POST', `${event}/plans/${active.plan.id}/adjustments`, { type: 'SWAP', guestIdA: id.guest('g6'), guestIdB: id.guest('g7'), planVersion: 1 }),
    'an activation': ({ call, event, draftId }) => call('POST', `${event}/plans/${draftId}/activate`, {}),
  };

  test.each(Object.entries(OPERATIONS))('%s is done completely or not at all, and the answer is never a false success', async (_name, operation) => {
    const seen = new Set();
    await atEveryCall({
      fault,
      prepare: async () => {
        const world = await worldWithPlans();
        const { resultPlanId } = await world.runJob('optimize', { seed: 2 });
        return { ...world, draftId: resultPlanId, before: await stateOf(world) };
      },
      run: operation,
      check: async (world, response, wasHit, n) => {
        const state = await stateOf(world);
        expectConsistent(state);
        const isUnchanged = JSON.stringify(state) === JSON.stringify(world.before);
        seen.add(isUnchanged ? 'unchanged' : 'changed');
        if (response.status < 300) {
          expect(isUnchanged, `call ${n}`).toBe(false);
        } else {
          // Not a success, so either nothing has happened, or a change was made whose answer got lost.
          expect(response.status, `call ${n}`).toBe(500);
          expect(response.body.error.code).toBe('INTERNAL_ERROR');
          if (!fault.isCarriedOut) expect(isUnchanged, `call ${n}`).toBe(true);
        }
        if (!wasHit) expect(response.status).toBeLessThan(300);
        // A change is complete: its data version and its history entry came with it.
        if (!isUnchanged) {
          const versions = [world.before, state].map(({ data }) => data.event.dataVersion);
          const entries = state.history.length - world.before.history.length;
          const isInputChange = JSON.stringify(state.data.guests) !== JSON.stringify(world.before.data.guests);
          expect(versions[1] - versions[0], `call ${n}`).toBe(isInputChange ? 1 : 0);
          expect(entries, `call ${n}`).toBe(isInputChange && !state.history[0].action.startsWith('RSVP') ? 0 : 1);
        }
      },
    });
    expect([...seen].sort()).toEqual(['changed', 'unchanged']);
  });

  test('AC-10: an import can always be completed by sending it again', async () => {
    const document = {
      importId: importId(2),
      families: [{ externalId: 'rao', name: 'Rao' }],
      tables: [{ externalId: 't4', label: 'Table 4', capacity: 8 }],
      guests: Array.from({ length: 30 }, (_, i) => ({ externalId: `r${i}`, firstName: `Rao ${i}`, familyExternalId: 'rao', rsvpStatus: 'CONFIRMED' })),
      relationships: [{ guestExternalIdA: 'r1', guestExternalIdB: 'g10', type: 'FRIEND' }],
    };
    const statuses = new Set();
    await atEveryCall({
      fault,
      prepare: worldWithPlans,
      run: ({ call, event }) => call('POST', `${event}/import`, document),
      check: async (world, response, _wasHit, n) => {
        statuses.add(response.status);
        expectConsistent(await stateOf(world));
        const { must, event, snapshot } = world;
        const { import: completed } = await must(200, 'POST', `${event}/import`, document);
        expect(completed.status, `call ${n}`).toBe('COMPLETED');
        const data = await snapshot();
        expect([data.families.length, data.tables.length, data.guests.length, data.relationships.length]).toEqual([3, 4, 43, 3]);
        expect(validateEventSnapshot(data).errors).toEqual([]);
        expect((await must(200, 'GET', `${event}/plans/active`)).plan.isStale).toBe(true);
      },
    });
    expect([...statuses].sort()).toEqual([200, 207, 500]);
  });

  test('a deletion can always be completed by sending it again', async () => {
    await atEveryCall({
      fault,
      prepare: worldWithPlans,
      run: async ({ call, event, backend }) => {
        const response = await call('DELETE', event);
        await backend.idle();
        return response;
      },
      check: async ({ call, event, backend }, response, _wasHit, n) => {
        const again = await call('DELETE', event);
        await backend.idle();
        // 404 means that the first request has already done everything.
        expect([202, 404], `call ${n}`).toContain(again.status);
        expect(backend.table.size(), `call ${n}, ${response.status}, ${again.status}`).toBe(0);
      },
    });
  });
});
