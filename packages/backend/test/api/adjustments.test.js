/** Manual moves, swaps and locks (`FR-11`, `AC-13`), and what they do to the explanations (`FR-13`). */
import { validatePlan } from '@shaadi/validator';
import { beforeEach, describe, expect, test } from 'vitest';
import { codesOf, expectExplained } from '../../../optimizer/test/helpers/explanations.js';
import { WEDDING, createWorld, freeSeat, seatOf } from '../helpers/backend.js';

let world;
let active;
let url;

/**
 * The small wedding with a known plan: the Sharmas at table 1, the Patels with g10 at table 2, the friends
 * g8 and g9 at table 3.
 */
const PLACES = { g1: ['t1', 1], g2: ['t1', 3], g3: ['t1', 4], g4: ['t1', 5], g5: ['t2', 1], g6: ['t2', 2], g7: ['t2', 3], g10: ['t2', 4], g8: ['t3', 2], g9: ['t3', 3] };

beforeEach(async () => {
  world = await createWorld();
  await world.activatePlan();
  active = await placeGuests();
  url = `${world.event}/plans/${active.plan.id}/adjustments`;
});

/** Bring every guest to the planned seat, through the API: first to a free seat, then home. */
async function placeGuests() {
  const { must, event, id } = world;
  const current = () => must(200, 'GET', `${event}/plans/active`);
  for (const [g, [t, seatNumber]] of Object.entries(PLACES)) {
    const { plan, assignments } = await current();
    const occupant = assignments.find((a) => a.tableId === id.table(t) && a.seatNumber === seatNumber);
    if (occupant?.guestId === id.guest(g)) continue;
    const request = occupant
      ? { type: 'SWAP', guestIdA: id.guest(g), guestIdB: occupant.guestId }
      : { type: 'MOVE', guestId: id.guest(g), toTableId: id.table(t), toSeatNumber: seatNumber };
    await world.call('POST', `${event}/plans/${plan.id}/adjustments`, { ...request, planVersion: plan.version });
  }
  return current();
}

const current = () => world.must(200, 'GET', `${world.event}/plans/active`);
const adjust = async (body, { plan } = active) => world.must(200, 'POST', url, { planVersion: plan.version, ...body });
const refusedAdjustment = (status, code, body) => world.refused(status, code, 'POST', url, { planVersion: active.plan.version, ...body });
const move = (g, t, seatNumber) => ({ type: 'MOVE', guestId: world.id.guest(g), toTableId: world.id.table(t), toSeatNumber: seatNumber });
const swap = (a, b) => ({ type: 'SWAP', guestIdA: world.id.guest(a), guestIdB: world.id.guest(b) });
const lock = (g, isLocked) => ({ type: 'TOGGLE_LOCK', guestId: world.id.guest(g), ...(isLocked === undefined ? {} : { isLocked }) });
const placeOf = (assignments, g) => {
  const { tableId, seatNumber } = seatOf(assignments, world.id.guest(g));
  return [tableId, seatNumber];
};

test('the fixture has the planned seats', () => {
  const places = Object.fromEntries(Object.keys(PLACES).map((g) => [g, placeOf(active.assignments, g)]));
  expect(places).toEqual(Object.fromEntries(Object.entries(PLACES).map(([g, [t, seat]]) => [g, [world.id.table(t), seat]])));
});

describe('a valid adjustment', () => {
  test('a move changes the seat, the score, the version and the history in one step', async () => {
    const { id, snapshot, history } = world;
    const entries = (await history()).length;
    const result = await adjust(move('g10', 't3', 4));
    expect(result).toMatchObject({ planId: active.plan.id, planVersion: active.plan.version + 1, affectedTableIds: [id.table('t2'), id.table('t3')].sort() });

    const after = await current();
    expect(after.plan).toMatchObject({ version: result.planVersion, status: 'ACTIVE', scoreBreakdown: result.scoreBreakdown, validationSummary: result.validationSummary });
    expect(placeOf(after.assignments, 'g10')).toEqual([id.table('t3'), 4]);
    for (const updated of result.updatedAssignments) expect(seatOf(after.assignments, updated.guestId)).toEqual(updated);
    const untouched = (a) => !result.updatedAssignments.some((u) => u.guestId === a.guestId);
    expect(after.assignments.filter(untouched)).toEqual(active.assignments.filter(untouched));

    const validation = validatePlan({ snapshot: await snapshot(), assignments: after.assignments, mode: 'FULL', weights: after.plan.scoreBreakdown.weights });
    expect(validation.violations).toEqual([]);
    expect(after.plan.scoreBreakdown.total).toBeCloseTo(validation.scoreBreakdown.total, 10);
    const [entry, ...rest] = await history();
    expect(rest).toHaveLength(entries);
    expect(entry).toMatchObject({
      action: 'MANUAL_MOVE',
      actorId: 'planner',
      planId: active.plan.id,
      details: { changes: [{ guestId: id.guest('g10'), from: { tableId: id.table('t2'), seatNumber: 4 }, to: { tableId: id.table('t3'), seatNumber: 4 } }] },
    });
  });

  test('AC-13: a swap exchanges both seats with one new version and one history entry', async () => {
    const { id, history } = world;
    const entries = (await history()).length;
    const result = await adjust(swap('g10', 'g9'));
    const after = await current();
    expect(placeOf(after.assignments, 'g10')).toEqual([id.table('t3'), 3]);
    expect(placeOf(after.assignments, 'g9')).toEqual([id.table('t2'), 4]);
    expect(after.plan.version).toBe(active.plan.version + 1);
    expect(result.planVersion).toBe(after.plan.version);
    const all = await history();
    expect(all).toHaveLength(entries + 1);
    expect(all[0]).toMatchObject({ action: 'MANUAL_SWAP' });
    expect(all[0].details.changes).toHaveLength(2);
  });

  test('the type of a seat follows the new place', async () => {
    const { id } = world;
    const { updatedAssignments } = await adjust(move('g10', 't3', 1));
    expect(seatOf(updatedAssignments, id.guest('g10')).slotType).toBe('WHEELCHAIR');
  });

  test('a lock is set, opened, and toggled when the request does not say which', async () => {
    const { id, history } = world;
    const isLocked = async () => seatOf((await current()).assignments, id.guest('g9')).isLocked;
    await adjust(lock('g9'));
    expect(await isLocked()).toBe(true);
    expect((await history())[0]).toMatchObject({ action: 'SEAT_LOCK_TOGGLED', summary: expect.stringMatching(/^Seat locked/) });
    const { planVersion } = await adjust(lock('g9', true), await current());
    expect(planVersion).toBe((await current()).plan.version);
    await adjust(lock('g9', false), await current());
    expect(await isLocked()).toBe(false);
    expect((await history())[0].summary).toMatch(/^Seat unlocked/);
  });

  test('a draft can be adjusted too, and the active plan stays as it is', async () => {
    const { runJob, must, event, getPlan, id } = world;
    const { resultPlanId } = await runJob('optimize', { seed: 9 });
    const { assignments } = await getPlan(resultPlanId);
    const before = seatOf(assignments, id.guest('g9'));
    await must(200, 'POST', `${event}/plans/${resultPlanId}/adjustments`, { ...lock('g9'), planVersion: 1 });
    expect(seatOf((await getPlan(resultPlanId)).assignments, id.guest('g9'))).toMatchObject({ seatNumber: before.seatNumber, isLocked: true });
    expect(await current()).toEqual(active);
  });

  test('the comparison with the previous plan includes the adjustment', async () => {
    const { runJob, must, event, getPlan, id, refused } = world;
    const { resultPlanId } = await runJob('reoptimize');
    const { plan, assignments } = await getPlan(resultPlanId);
    expect(plan.diffSummary).toMatchObject({ added: 0, removed: 0, unchanged: 10 });
    const seat = seatOf(assignments, id.guest('g10'));
    const { diffSummary } = await must(200, 'POST', `${event}/plans/${resultPlanId}/adjustments`, { type: 'MOVE', guestId: seat.guestId, ...freeSeat(assignments, [seat.tableId]), planVersion: 1 });
    expect(diffSummary).toMatchObject({ moved: 0, reseated: 1, unchanged: 9 });
    expect((await must(200, 'GET', `${event}/plans/${resultPlanId}/diff`)).summary).toEqual(diffSummary);

    await must(200, 'POST', `${event}/plans/${resultPlanId}/activate`, {});
    await refused(409, 'PLAN_NOT_ADJUSTABLE', 'POST', url, { ...lock('g9'), planVersion: active.plan.version });
  });

  test('a request that changes nothing writes nothing', async () => {
    const { backend } = world;
    const writes = backend.writes();
    for (const body of [move('g10', 't2', 4), lock('g9', false)]) {
      expect(await adjust(body)).toMatchObject({ planVersion: active.plan.version, updatedAssignments: [], affectedTableIds: [] });
    }
    expect(backend.writes()).toBe(writes);
    expect(await current()).toEqual(active);
  });
});

describe('explanations after an adjustment', () => {
  const summaryOf = (assignments, g) => seatOf(assignments, world.id.guest(g)).explanationSummary;

  test('nobody keeps a claim about family or friends that is no longer true', async () => {
    const { snapshot } = world;
    expect(summaryOf(active.assignments, 'g9')).toBe('Seated with 1 friend at this table.');
    expect(summaryOf(active.assignments, 'g2')).toBe('Seated with 3 of 3 other Sharma members.');

    // g9 leaves the friend g8 and takes the place of g4, who leaves the family.
    const { updatedAssignments } = await adjust(swap('g9', 'g4'));
    const { assignments } = await current();
    expectExplained({ snapshot: await snapshot(), assignments });
    for (const g of ['g8', 'g9', 'g4']) expect(codesOf(seatOf(assignments, world.id.guest(g))), g).not.toEqual(expect.arrayContaining(['FRIEND_GROUP']));
    expect(codesOf(seatOf(assignments, world.id.guest('g4')))).not.toContain('FAMILY_COHESION');
    for (const g of ['g1', 'g2', 'g3']) expect(summaryOf(assignments, g), g).toContain('eated with 2 of 3 other Sharma members');
    // Only the six guests of the two tables were affected; the Patels are as before.
    expect(updatedAssignments.map((a) => a.guestId).sort()).toEqual(['g1', 'g2', 'g3', 'g4', 'g8', 'g9'].map(world.id.guest).sort());
  });

  test('a guest who comes to family or friends gets the reason', async () => {
    await adjust(swap('g8', 'g7'));
    await adjust(move('g9', 't2', 5), await current());
    const { assignments } = await current();
    expectExplained({ snapshot: await world.snapshot(), assignments });
    expect(summaryOf(assignments, 'g9')).toBe('Seated with 1 friend at this table.');
  });

  test('a lock adds its reason and takes it away again', async () => {
    await adjust(lock('g10'));
    const locked = await current();
    expect(summaryOf(locked.assignments, 'g10')).toBe('Seat locked by the planner.');
    expectExplained({ snapshot: await world.snapshot(), assignments: locked.assignments });
    await adjust(lock('g10'), locked);
    expect(summaryOf((await current()).assignments, 'g10')).toBe(summaryOf(active.assignments, 'g10'));
  });

  test('a re-optimized plan says what was kept from the plan before, also after a move', async () => {
    const { activatePlan, snapshot, event, must, id } = world;
    const { plan, assignments } = await activatePlan('reoptimize');
    expectExplained({ snapshot: await snapshot(), assignments, baselineAssignments: active.assignments });
    const seat = seatOf(assignments, id.guest('g10'));
    const target = freeSeat(assignments, [id.table('t2'), id.table('t3')].filter((t) => t !== seat.tableId));
    await must(200, 'POST', `${event}/plans/${plan.id}/adjustments`, { type: 'MOVE', guestId: seat.guestId, ...target, planVersion: plan.version });
    const after = (await current()).assignments;
    expectExplained({ snapshot: await snapshot(), assignments: after, baselineAssignments: active.assignments });
    expect(codesOf(seatOf(after, seat.guestId))).not.toContain('PRESERVED_FROM_PREVIOUS_PLAN');
  });
});

describe('an adjustment that is not possible', () => {
  test('AC-13: a broken rule is a 422 that names it, and nothing changes', async () => {
    const { id, history } = world;
    const entries = await history();
    const cases = [
      [move('g5', 't1', 6), 'HC-02', [id.guest('g2'), id.guest('g5')].sort()], // The two avoid each other.
      [move('g10', 't2', 1), 'HC-07', [id.guest('g5'), id.guest('g10')].sort()], // Occupied.
      [move('g1', 't3', 1), 'HC-04', [id.guest('g1')]], // Needs warmth.
      [move('g1', 't1', 6), 'HC-03', [id.guest('g1')]], // Needs a wheelchair seat.
    ];
    for (const [body, constraintId, guestIds] of cases) {
      const error = await refusedAdjustment(422, 'HARD_CONSTRAINT_VIOLATION', body);
      expect(error.message).toBe(`Manual move violates ${error.details.length} hard constraint${error.details.length === 1 ? '' : 's'}.`);
      const violation = error.details.find((v) => v.constraintId === constraintId);
      expect(violation, constraintId).toMatchObject({ introduced: true, message: expect.any(String) });
      expect(violation.guestIds).toEqual(guestIds);
    }
    await refusedAdjustment(422, 'HARD_CONSTRAINT_VIOLATION', move('g10', 't3', 7)); // Table 3 has 6 seats.
    await refusedAdjustment(422, 'HARD_CONSTRAINT_VIOLATION', move('g10', 'nowhere', 1));
    expect((await refusedAdjustment(422, 'HARD_CONSTRAINT_VIOLATION', swap('g1', 'g2'))).message).toMatch(/^Manual swap violates/);
    expect(await current()).toEqual(active);
    expect(await history()).toEqual(entries);
  });

  test('locked guests and seats are a 409', async () => {
    await adjust(lock('g9'));
    active = await current();
    for (const body of [move('g9', 't2', 5), swap('g9', 'g10'), swap('g10', 'g9'), move('g10', 't3', 3)]) {
      const error = await refusedAdjustment(409, 'SEAT_LOCKED', body);
      expect(error.details[0].guestIds).toContain(world.id.guest('g9'));
    }
    expect(await current()).toEqual(active);
  });

  test('an outdated plan version is a 409', async () => {
    await adjust(lock('g9'));
    const error = await refusedAdjustment(409, 'VERSION_CONFLICT', lock('g8'));
    expect(error.details).toEqual([{ entityType: 'PLAN', entityId: active.plan.id, currentVersion: active.plan.version + 1 }]);
  });

  test('wrong requests are a 422', async () => {
    const codes = async (body) => (await refusedAdjustment(422, 'INPUT_INVALID', body)).details.map((d) => d.code);
    expect(await codes({})).toEqual(['INVALID_ENUM']);
    expect(await codes({ type: 'ROTATE' })).toEqual(['INVALID_ENUM']);
    expect(await codes({ ...move('g10', 't3', 4), planVersion: undefined })).toEqual(['INVALID_VERSION']);
    expect(await codes({ ...move('g10', 't3', 4), guestIdB: 'x' })).toEqual(['UNKNOWN_FIELD']);
    expect(await codes({ type: 'MOVE', guestId: world.id.guest('g10') })).toEqual(['MISSING_FIELD']);
    expect(await codes({ ...move('g10', 't3', 4), toSeatNumber: '4' })).toEqual(['MISSING_FIELD']);
    expect(await codes(lock('g9', 'yes'))).toEqual(['MISSING_FIELD']);
    expect(await codes(swap('g9', 'g9'))).toEqual(['SAME_GUEST']);
    expect(await codes(move('g12', 't3', 4))).toEqual(['GUEST_NOT_ASSIGNED']);
    expect(await codes(swap('g12', 'g13'))).toEqual(['GUEST_NOT_ASSIGNED', 'GUEST_NOT_ASSIGNED']);
  });

  test('two moves to the same free seat at the same moment: one wins', async () => {
    const { call, id } = world;
    const results = await Promise.all(['g10', 'g7', 'g6'].map((g) => call('POST', url, { ...move(g, 't3', 5), planVersion: active.plan.version })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    const { assignments } = await current();
    expect(assignments.filter((a) => a.tableId === id.table('t3') && a.seatNumber === 5)).toHaveLength(1);
    expect(new Set(assignments.map((a) => `${a.tableId} ${a.seatNumber}`)).size).toBe(10);
  });

  test('a change of the data between the check and the write makes it fail', async () => {
    const { backend, call, id, eventId } = world;
    backend.faults.transact = async (transact, actions) => {
      delete backend.faults.transact;
      const { guests } = backend.repositories;
      await guests.update(await guests.get(eventId, id.guest('g10')), { requiresWarmSeating: true }, { now: '2026-12-18T12:00:00.000Z' });
      return transact(actions);
    };
    const { status, body } = await call('POST', url, { ...move('g10', 't3', 4), planVersion: active.plan.version });
    expect([status, body.error.code]).toEqual([409, 'VERSION_CONFLICT']);
    expect((await current()).assignments).toEqual(active.assignments);
  });

  test('when the database fails, the plan stays as it was', async () => {
    world.backend.faults.transact = () => Promise.reject(new Error('Service unavailable'));
    const { status } = await world.call('POST', url, { ...swap('g10', 'g9'), planVersion: active.plan.version });
    expect(status).toBe(500);
    expect(await current()).toEqual(active);
  });
});

describe('a plan that the latest RSVP changes made invalid', () => {
  beforeEach(async () => {
    await world.setRsvp({ g11: 'CONFIRMED' });
    active = await current();
  });

  test('cannot be repaired by moving other guests; the answer says so', async () => {
    const error = await refusedAdjustment(422, 'HARD_CONSTRAINT_VIOLATION', move('g10', 't3', 4));
    expect(error.message).toBe('The plan already violates 1 hard constraint with the current event data, and this change does not solve that. Re-optimize it first.');
    expect(error.details).toMatchObject([{ constraintId: 'HC-05', guestIds: [world.id.guest('g11')], introduced: false }]);
  });

  test('can still be locked, and the re-optimization respects the lock', async () => {
    const { validationSummary, scoreBreakdown } = await adjust(lock('g10'));
    expect(validationSummary).toMatchObject({ isValid: false, violationCount: 1 });
    expect(scoreBreakdown.total).toEqual(expect.any(Number));
    const { assignments } = await world.activatePlan('reoptimize');
    expect(seatOf(assignments, world.id.guest('g10'))).toMatchObject({ tableId: world.id.table('t2'), seatNumber: 4, isLocked: true });
    expect(seatOf(assignments, world.id.guest('g11'))).toBeDefined();
  });
});

test('a move can repair the one problem a plan has', async () => {
  const { must, event, id } = world;
  await must(200, 'PATCH', `${event}/guests/${id.guest('g10')}`, { version: 1, requiresWarmSeating: true });
  active = await current();
  expect(active.plan.isStale).toBe(true);
  const { validationSummary } = await adjust(move('g10', 't1', 6));
  expect(validationSummary.isValid).toBe(true);
  const { assignments } = await current();
  expectExplained({ snapshot: await world.snapshot(), assignments: assignments.filter((a) => a.tableId === id.table('t1')), baselineAssignments: [] });
});

test('two full tables of 30 can be swapped within one transaction', async () => {
  const guests = (family, n) => Array.from({ length: n }, (_, i) => ({ externalId: `${family}${i}`, firstName: `${family}${i}`, familyExternalId: family, rsvpStatus: 'CONFIRMED' }));
  const large = await createWorld({
    data: {
      families: [{ externalId: 'a', name: 'A' }, { externalId: 'b', name: 'B' }],
      tables: [1, 2].map((n) => ({ externalId: `t${n}`, label: `Table ${n}`, capacity: 30 })),
      guests: [...guests('a', 30), ...guests('b', 30)],
    },
  });
  const { plan, assignments } = await large.activatePlan();
  const [first, second] = ['a0', 'b0'].map((g) => seatOf(assignments, large.id.guest(g)));
  expect(first.tableId).not.toBe(second.tableId);
  const result = await large.must(200, 'POST', `${large.event}/plans/${plan.id}/adjustments`, { type: 'SWAP', guestIdA: first.guestId, guestIdB: second.guestId, planVersion: 1 });
  // All 60 explanations name the number of relatives at the table, so all of them change.
  expect(result.updatedAssignments).toHaveLength(60);
  const after = await large.must(200, 'GET', `${large.event}/plans/active`);
  expectExplained({ snapshot: await large.snapshot(), assignments: after.assignments });
});

test('the small wedding has the guests that this file relies on', () => {
  expect(WEDDING.guests.filter((g) => g.rsvpStatus === 'CONFIRMED').map((g) => g.externalId).sort()).toEqual(Object.keys(PLACES).sort());
});
