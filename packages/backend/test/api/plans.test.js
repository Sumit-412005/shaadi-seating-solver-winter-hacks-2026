/** Reading, comparing, validating and activating plans (`FR-08`, `AC-01`, `AC-08`, `AC-09`). */
import { createSeatingPlan } from '@shaadi/domain';
import { beforeEach, describe, expect, test } from 'vitest';
import { expectExplained } from '../../../optimizer/test/helpers/explanations.js';
import { createWorld, seatOf } from '../helpers/backend.js';

let world;
let plans;
beforeEach(async () => {
  world = await createWorld();
  plans = `${world.event}/plans`;
});

const activate = (planId, body = {}) => world.must(200, 'POST', `${plans}/${planId}/activate`, body);
const refusedActivation = (status, code, planId, body = {}) => world.refused(status, code, 'POST', `${plans}/${planId}/activate`, body);
const activePlan = () => world.must(200, 'GET', `${plans}/active`);
const draft = async (options) => (await world.runJob('optimize', options)).resultPlanId;

/** A plan header in a status that the API never shows with seats. */
async function storedPlan(status) {
  const { repositories } = world.backend;
  const header = await repositories.plans.stageHeader(createSeatingPlan({ id: world.backend.newId('pln'), eventId: world.eventId, jobId: null, inputDataVersion: 1, expectedAssignmentCount: 1 }));
  return status === 'STAGING' ? header : repositories.plans.abandon(world.eventId, header.id, { now: '2026-12-18T12:00:00.000Z' });
}

describe('reading plans', () => {
  test('a plan comes with its score, its validation and all explained seats', async () => {
    const { getPlan, must, snapshot } = world;
    const planId = await draft();
    const { plan, assignments } = await getPlan(planId);
    expect(plan.scoreBreakdown).toEqual({ total: expect.any(Number), components: expect.any(Object), weights: expect.any(Object) });
    expect(Object.keys(plan.scoreBreakdown.components).sort()).toEqual(['SP-01', 'SP-02', 'SP-03', 'SP-04', 'SP-05']);
    expect(assignments).toHaveLength(10);
    expectExplained({ snapshot: await snapshot(), assignments });
    expect(await must(200, 'GET', `${plans}/${planId}/assignments`)).toEqual({ planId, planVersion: 1, assignments });
  });

  test('are listed newest first without their seats, by status and in pages', async () => {
    const { must } = world;
    const ids = [];
    for (let seed = 1; seed <= 4; seed++) ids.unshift(await draft({ seed }));
    await activate(ids[3]);
    await activate(ids[1], {});
    await storedPlan('STAGING');
    const abandoned = await storedPlan('ABANDONED');

    const list = async (query) => (await must(200, 'GET', `${plans}${query}`)).plans;
    expect((await list('')).map((p) => [p.id, p.status, p.planNumber, p.isStale])).toEqual([
      [ids[0], 'DRAFT', 4, false],
      [ids[1], 'ACTIVE', 3, false],
      [ids[2], 'DRAFT', 2, false],
      [ids[3], 'ARCHIVED', 1, false],
    ]);
    expect((await list('?status=DRAFT')).map((p) => p.id)).toEqual([ids[0], ids[2]]);
    expect((await list('?status=ABANDONED')).map((p) => p.id)).toEqual([abandoned.id]);
    expect(JSON.stringify(await list(''))).not.toContain('explanation');

    const collected = [];
    for (let cursor = ''; cursor !== null; ) {
      const page = await must(200, 'GET', `${plans}?limit=2${cursor && `&cursor=${encodeURIComponent(cursor)}`}`);
      collected.push(...page.plans.map((p) => p.id));
      cursor = page.nextCursor;
    }
    expect(collected).toEqual(ids);
  });

  test('a plan that was never verified has no seats to show, compare, validate or adjust', async () => {
    const { getPlan, refused, id } = world;
    for (const status of ['STAGING', 'ABANDONED']) {
      const { id: planId } = await storedPlan(status);
      expect(await getPlan(planId)).toMatchObject({ plan: { status }, assignments: null });
      await refused(409, 'PLAN_NOT_REVIEWABLE', 'GET', `${plans}/${planId}/assignments`);
      await refused(409, 'PLAN_NOT_REVIEWABLE', 'GET', `${plans}/${planId}/diff`);
      await refused(409, 'PLAN_NOT_REVIEWABLE', 'POST', `${plans}/${planId}/validate`);
      await refused(409, 'PLAN_NOT_ADJUSTABLE', 'POST', `${plans}/${planId}/adjustments`, { type: 'TOGGLE_LOCK', guestId: id.guest('g1'), planVersion: 1 });
    }
  });

  test('unknown plans, and plans of another event, are a 404', async () => {
    const { refused, backend } = world;
    const other = await createWorld({ backend });
    const foreign = (await other.activatePlan()).plan.id;
    for (const planId of ['pln_00000000000000000000000000', 'nonsense', foreign]) {
      for (const path of ['', '/assignments', '/diff']) await refused(404, 'NOT_FOUND', 'GET', `${plans}/${planId}${path}`);
      for (const path of ['/validate', '/activate']) await refused(404, 'NOT_FOUND', 'POST', `${plans}/${planId}${path}`, {});
    }
    await refused(404, 'NOT_FOUND', 'GET', `${plans}/active`);
  });
});

describe('comparing plans', () => {
  test('lists what happened to every guest since the plan before', async () => {
    const { must, setRsvp, runJob, getPlan, activatePlan, id } = world;
    const before = await activatePlan();
    await setRsvp({ g5: 'DECLINED', g11: 'CONFIRMED', g12: 'CONFIRMED' });
    const planId = (await runJob('reoptimize')).resultPlanId;
    const after = await getPlan(planId);
    const { summary, details, baselinePlanId } = await must(200, 'GET', `${plans}/${planId}/diff`);
    expect(baselinePlanId).toBe(before.plan.id);
    expect(summary).toEqual(after.plan.diffSummary);
    expect(summary).toMatchObject({ added: 2, removed: 1 });

    // Count again from the two lists of seats.
    const kinds = { moved: 0, reseated: 0, unchanged: 0 };
    for (const a of after.assignments) {
      const old = seatOf(before.assignments, a.guestId);
      if (old) kinds[old.tableId !== a.tableId ? 'moved' : old.seatNumber !== a.seatNumber ? 'reseated' : 'unchanged'] += 1;
    }
    expect(summary).toMatchObject(kinds);
    expect(JSON.stringify(details)).toContain(id.guest('g5'));

    const self = await must(200, 'GET', `${plans}/${planId}/diff?baselinePlanId=${planId}`);
    expect(self.summary).toMatchObject({ added: 0, removed: 0, moved: 0, reseated: 0, unchanged: 11, unlockedDueToInvalidity: [] });
  });

  test('a first plan needs the name of the plan to compare with', async () => {
    const planId = await draft();
    expect((await world.refused(422, 'INPUT_INVALID', 'GET', `${plans}/${planId}/diff`)).details).toMatchObject([{ code: 'BASELINE_REQUIRED' }]);
    await world.refused(404, 'NOT_FOUND', 'GET', `${plans}/${planId}/diff?baselinePlanId=pln_00000000000000000000000000`);
  });
});

describe('validating a plan', () => {
  test('shows what the latest changes did to it, and stores nothing', async () => {
    const { must, setRsvp, activatePlan, backend, getPlan } = world;
    const { plan } = await activatePlan();
    const validate = () => must(200, 'POST', `${plans}/${plan.id}/validate`);
    expect(await validate()).toMatchObject({ planId: plan.id, isValid: true, isComplete: true, isStale: false, violations: [], inputErrors: [], scoreBreakdown: plan.scoreBreakdown });

    await setRsvp({ g5: 'DECLINED', g11: 'CONFIRMED' });
    const writes = backend.writes();
    const review = await validate();
    expect(review).toMatchObject({ isValid: false, isStale: true, isComplete: true, currentDataVersion: review.inputDataVersion + 1 });
    expect(review.violations.map((v) => v.constraintId).sort()).toEqual(['HC-05', 'HC-06']);
    expect(review.violationCounts).toMatchObject({ 'HC-05': 1, 'HC-06': 1 });
    expect(backend.writes()).toBe(writes);
    expect((await getPlan(plan.id)).plan.validationSummary).toEqual(plan.validationSummary);
  });

  test('counts only confirmed guests with a seat that exists as seated', async () => {
    const { must, setRsvp, activatePlan, event, id, snapshot } = world;
    const { plan, assignments } = await activatePlan();
    const numbers = async () => (await must(200, 'POST', `${plans}/${plan.id}/validate`)).validationSummary;
    expect(await numbers()).toMatchObject({ confirmedCount: 10, seatedCount: 10 });

    await setRsvp({ g5: 'DECLINED', g6: 'PENDING', g12: 'CONFIRMED' });
    expect(await numbers()).toMatchObject({ confirmedCount: 9, seatedCount: 8 });

    const coming = assignments.filter(({ guestId }) => ![id.guest('g5'), id.guest('g6')].includes(guestId));
    const isLast = (seat) => coming.every((other) => other.tableId !== seat.tableId || other.seatNumber <= seat.seatNumber);
    const last = coming.find((seat) => seat.tableId !== id.table('t1') && seat.seatNumber > 1 && isLast(seat));
    const table = (await snapshot()).tables.find(({ id: tableId }) => tableId === last.tableId);
    await must(200, 'PATCH', `${event}/tables/${table.id}`, { version: table.version, capacity: last.seatNumber - 1, wheelchairSlots: 0 });
    expect(await numbers()).toMatchObject({ confirmedCount: 9, seatedCount: 7 });

    const atDeletedTable = coming.filter(({ tableId }) => tableId === id.table('t1')).length;
    expect(atDeletedTable).toBeGreaterThan(0);
    await must(204, 'DELETE', `${event}/tables/${id.table('t1')}?force=true`);
    expect(await numbers()).toMatchObject({ confirmedCount: 9, seatedCount: 7 - atDeletedTable });
  });

  test('data that breaks a rule of its own is reported as such', async () => {
    const { must, activatePlan, backend, eventId, id } = world;
    const { plan } = await activatePlan();
    const friendship = await backend.repositories.relationships.get(eventId, id.relationship('g8', 'g9'));
    await backend.repositories.imports.writeEntities('RELATIONSHIP', [{ ...friendship, type: 'ENEMY' }]);
    const review = await must(200, 'POST', `${plans}/${plan.id}/validate`);
    expect(review).toMatchObject({ isValid: false, violations: [], scoreBreakdown: null });
    expect(review.inputErrors.length).toBeGreaterThan(0);
  });
});

describe('activating a plan', () => {
  test('makes it the only active one, and archives the previous one', async () => {
    const { getEvent, getPlan, history, event, must } = world;
    const [first, second] = [await draft({ seed: 1 }), await draft({ seed: 2 })];
    expect((await activate(first)).plan).toMatchObject({ id: first, status: 'ACTIVE', isStale: false });
    expect((await activate(second, { planVersion: 1 })).plan).toMatchObject({ id: second, status: 'ACTIVE' });
    expect((await getEvent()).activePlanId).toBe(second);
    expect((await getPlan(first)).plan.status).toBe('ARCHIVED');
    expect((await must(200, 'GET', `${plans}?status=ACTIVE`)).plans.map((p) => p.id)).toEqual([second]);
    const entries = (await history()).filter((e) => e.action === 'PLAN_ACTIVATED');
    expect(entries).toMatchObject([
      { planId: second, actorId: 'planner', summary: 'Plan 2 activated.', details: { previousPlanId: first, isStale: false } },
      { planId: first, details: { previousPlanId: null } },
    ]);
    expect((await must(200, 'GET', `${event}/summary`)).summary.activePlan.id).toBe(second);
  });

  test('again changes nothing', async () => {
    const { backend } = world;
    const planId = await draft();
    const { plan } = await activate(planId);
    const writes = backend.writes();
    expect((await activate(planId)).plan).toEqual(plan);
    expect(backend.writes()).toBe(writes);
  });

  test('AC-08: STAGING and ABANDONED plans cannot become active, and the active plan stays', async () => {
    await activate(await draft());
    const before = await activePlan();
    for (const status of ['STAGING', 'ABANDONED']) {
      const { id: planId } = await storedPlan(status);
      const error = await refusedActivation(409, 'PLAN_NOT_ACTIVATABLE', planId, { acceptStale: true, restoreArchived: true });
      expect(error.details).toEqual([{ entityType: 'PLAN', entityId: planId, status }]);
    }
    expect(await activePlan()).toEqual(before);
  });

  test('an archived plan comes back only on explicit request', async () => {
    const [first, second] = [await draft({ seed: 1 }), await draft({ seed: 2 })];
    await activate(first);
    await activate(second);
    await refusedActivation(409, 'PLAN_NOT_ACTIVATABLE', first);
    expect((await activePlan()).plan.id).toBe(second);
    await activate(first, { restoreArchived: true });
    expect((await activePlan()).plan.id).toBe(first);
    expect((await world.getPlan(second)).plan.status).toBe('ARCHIVED');
  });

  test('AC-09: a stale plan that breaks a rule now is a 422 with the violations, even if staleness is accepted', async () => {
    const { setRsvp, id } = world;
    const active = await draft({ seed: 1 });
    await activate(active);
    const planId = await draft({ seed: 2 });
    await setRsvp({ g11: 'CONFIRMED' });
    const before = await activePlan();
    for (const body of [{}, { acceptStale: true }]) {
      const error = await refusedActivation(422, 'HARD_CONSTRAINT_VIOLATION', planId, body);
      expect(error.message).toBe('The plan violates 1 hard constraint with the current event data. Re-optimize it first.');
      expect(error.details).toMatchObject([{ constraintId: 'HC-05', guestIds: [id.guest('g11')] }]);
    }
    expect(await activePlan()).toEqual(before);
  });

  test('a stale plan that is still valid needs an explicit yes', async () => {
    const { must, event, id, getEvent, history } = world;
    const planId = await draft();
    const { dataVersion } = await getEvent();
    await must(200, 'PATCH', `${event}/guests/${id.guest('g12')}`, { version: 1, dietaryNotes: 'Vegan' });
    const error = await refusedActivation(409, 'PLAN_STALE', planId);
    expect(error.details).toEqual([{ entityType: 'PLAN', entityId: planId, inputDataVersion: dataVersion, currentDataVersion: dataVersion + 1 }]);
    expect((await getEvent()).activePlanId).toBeNull();

    const { plan } = await activate(planId, { acceptStale: true });
    expect(plan).toMatchObject({ status: 'ACTIVE', isStale: true, validationSummary: { isValid: true, validatedAtDataVersion: dataVersion + 1 } });
    expect((await history())[0]).toMatchObject({ summary: 'Plan 1 activated, although the event data had changed since it was computed.', details: { isStale: true } });
  });

  test('an incomplete plan is refused, although nothing that is stored breaks a rule', async () => {
    const { backend, getPlan, id } = world;
    const planId = await draft();
    const { assignments } = await getPlan(planId);
    // The guest loses the seat and declines: what is left is valid, but it is not the plan that was verified.
    await backend.repositories.plans.stageAssignments(planId, assignments.filter((a) => a.guestId !== id.guest('g10')));
    await world.setRsvp({ g10: 'DECLINED' });
    const error = await refusedActivation(409, 'PLAN_NOT_ACTIVATABLE', planId, { acceptStale: true });
    expect(error.message).toBe('Some seats of the plan are missing in the database.');
  });

  test('a plan that was adjusted since the planner saw it is refused', async () => {
    const { must, id } = world;
    const planId = await draft();
    await must(200, 'POST', `${plans}/${planId}/adjustments`, { type: 'TOGGLE_LOCK', guestId: id.guest('g1'), planVersion: 1 });
    expect((await refusedActivation(409, 'VERSION_CONFLICT', planId, { planVersion: 1 })).details).toMatchObject([{ currentVersion: 2 }]);
    await activate(planId, { planVersion: 2 });
  });

  test('data that breaks a rule of its own is refused', async () => {
    const { backend, eventId, id } = world;
    const planId = await draft();
    const friendship = await backend.repositories.relationships.get(eventId, id.relationship('g8', 'g9'));
    await backend.repositories.imports.writeEntities('RELATIONSHIP', [{ ...friendship, type: 'ENEMY' }]);
    expect((await refusedActivation(422, 'INPUT_INVALID', planId)).message).toBe('The event data is not valid, so no plan can be activated.');
  });

  test('wrong requests are refused', async () => {
    const planId = await draft();
    for (const body of [{ planVersion: 'latest' }, { acceptStale: 'yes' }, { restoreArchived: 1 }, { force: true }]) await refusedActivation(422, 'INPUT_INVALID', planId, body);
  });

  test('a change of the data between validation and activation makes it fail, and the active plan stays', async () => {
    const { backend, call, getEvent, id, eventId } = world;
    const active = await draft({ seed: 1 });
    await activate(active);
    const planId = await draft({ seed: 2 });
    backend.faults.transact = async (transact, actions) => {
      delete backend.faults.transact;
      const { guests } = backend.repositories;
      await guests.update(await guests.get(eventId, id.guest('g10')), { rsvpStatus: 'DECLINED' }, { now: '2026-12-18T12:00:00.000Z' });
      return transact(actions);
    };
    const { status, body } = await call('POST', `${plans}/${planId}/activate`, {});
    expect([status, body.error.code]).toEqual([409, 'VERSION_CONFLICT']);
    expect((await getEvent()).activePlanId).toBe(active);
    expect((await world.getPlan(active)).plan.status).toBe('ACTIVE');
    expect((await world.getPlan(planId)).plan.status).toBe('DRAFT');
  });

  test('two activations at the same moment: exactly one plan is active afterwards', async () => {
    const { call, getEvent, must } = world;
    const ids = [await draft({ seed: 1 }), await draft({ seed: 2 }), await draft({ seed: 3 })];
    const results = await Promise.all(ids.map((planId) => call('POST', `${plans}/${planId}/activate`, {})));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    const { activePlanId } = await getEvent();
    expect(activePlanId).toBe(results.find((r) => r.status === 200).body.plan.id);
    expect((await must(200, 'GET', `${plans}?status=ACTIVE`)).plans.map((p) => p.id)).toEqual([activePlanId]);
  });

  test('when the database fails, the previous plan stays active', async () => {
    const { backend, call } = world;
    await activate(await draft({ seed: 1 }));
    const before = await activePlan();
    const planId = await draft({ seed: 2 });
    backend.faults.transact = () => Promise.reject(new Error('ProvisionedThroughputExceeded'));
    const { status, body } = await call('POST', `${plans}/${planId}/activate`, {});
    expect([status, body.error.code]).toEqual([500, 'INTERNAL_ERROR']);
    expect(await activePlan()).toEqual(before);
  });
});
