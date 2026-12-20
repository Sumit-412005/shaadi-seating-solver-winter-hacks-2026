/**
 * Random sequences of requests from a planner. Whatever the order, the stored data stays valid, a refused
 * request writes nothing, plans that become active are valid, and explanations stay true.
 */
import { validateEventSnapshot } from '@shaadi/domain';
import { validatePlan } from '@shaadi/validator';
import * as fc from 'fast-check';
import { expect, test } from 'vitest';
import { expectExplained, specificReasons } from '../../../optimizer/test/helpers/explanations.js';
import { createTestBackend, createTestIds, createWorld } from '../helpers/backend.js';

const RSVP = ['CONFIRMED', 'PENDING', 'DECLINED'];
const ZONES = ['WARM', 'NEUTRAL', 'DRAFT_PRONE'];

/** An index that picks one of the records that exist when the request is made. */
const pickOne = fc.nat({ max: 999 });
const rsvp = fc.constantFrom(...RSVP);

/** Requests as plain data; `send` below turns them into calls. */
const requestArbitrary = fc.oneof(
  { weight: 4, arbitrary: fc.record({ kind: fc.constant('updateGuest'), guest: pickOne, changes: fc.record({ rsvpStatus: rsvp, requiresWheelchair: fc.boolean(), requiresWarmSeating: fc.boolean(), preferredZone: fc.constantFrom(null, ...ZONES) }, { requiredKeys: [] }) }) },
  { weight: 4, arbitrary: fc.record({ kind: fc.constant('rsvpBatch'), guests: fc.uniqueArray(pickOne, { minLength: 1, maxLength: 5 }), status: rsvp }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('addGuest'), rsvpStatus: rsvp, family: fc.option(pickOne), wheelchair: fc.boolean() }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('removeGuest'), guest: pickOne }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('removeFamily'), family: pickOne }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('relate'), a: pickOne, b: pickOne, type: fc.constantFrom('CONFLICT', 'FRIEND') }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('unrelate'), relationship: pickOne }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('updateTable'), table: pickOne, changes: fc.record({ capacity: fc.integer({ min: 1, max: 8 }), wheelchairSlots: fc.integer({ min: 0, max: 8 }), zone: fc.constantFrom(...ZONES) }, { requiredKeys: [] }) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('removeTable'), table: pickOne, force: fc.boolean() }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('addTable'), capacity: fc.integer({ min: 1, max: 8 }) }) },
  { weight: 4, arbitrary: fc.record({ kind: fc.constant('runJob'), path: fc.constantFrom('optimize', 'reoptimize'), seed: fc.nat({ max: 5 }), activateOnSuccess: fc.boolean() }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('activate'), plan: pickOne, acceptStale: fc.boolean(), restoreArchived: fc.boolean() }) },
  { weight: 4, arbitrary: fc.record({ kind: fc.constant('move'), plan: pickOne, seat: pickOne, table: pickOne, seatNumber: fc.integer({ min: 1, max: 8 }) }) },
  { weight: 4, arbitrary: fc.record({ kind: fc.constant('swap'), plan: pickOne, seatA: pickOne, seatB: pickOne }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('lock'), plan: pickOne, seat: pickOne }) },
);

const at = (list, index) => list[index % list.length];

/** Make a request against the data as it is now. @returns {Promise<{ status: number, body: object }|null>} `null` if there is nothing to pick. */
async function send({ call, event, backend }, request, { data, plans }) {
  const { guests, families, tables, relationships } = data;
  const patch = (path, entity, changes) => call('PATCH', `${event}/${path}/${entity.id}`, { version: entity.version, ...changes });
  const adjust = async (body) => {
    const { plan, assignments } = at(plans, request.plan) ?? {};
    if (!assignments?.length) return null;
    return call('POST', `${event}/plans/${plan.id}/adjustments`, { ...body(assignments), planVersion: plan.version });
  };
  switch (request.kind) {
    case 'updateGuest':
      return guests.length ? patch('guests', at(guests, request.guest), request.changes) : null;
    case 'rsvpBatch': {
      const chosen = [...new Set(request.guests.map((g) => at(guests, g)))].filter(Boolean);
      return chosen.length ? call('POST', `${event}/guests/rsvp`, { updates: chosen.map(({ id, version }) => ({ guestId: id, rsvpStatus: request.status, version })) }) : null;
    }
    case 'addGuest':
      return call('POST', `${event}/guests`, { firstName: 'New', rsvpStatus: request.rsvpStatus, requiresWheelchair: request.wheelchair, familyId: request.family !== null && families.length ? at(families, request.family).id : null });
    case 'removeGuest':
      return guests.length ? call('DELETE', `${event}/guests/${at(guests, request.guest).id}`) : null;
    case 'removeFamily':
      return families.length ? call('DELETE', `${event}/families/${at(families, request.family).id}`) : null;
    case 'relate':
      return guests.length ? call('POST', `${event}/relationships`, { guestIdA: at(guests, request.a).id, guestIdB: at(guests, request.b).id, type: request.type }) : null;
    case 'unrelate':
      return relationships.length ? call('DELETE', `${event}/relationships/${at(relationships, request.relationship).id}`) : null;
    case 'updateTable':
      return tables.length ? patch('tables', at(tables, request.table), request.changes) : null;
    case 'removeTable':
      return tables.length ? call('DELETE', `${event}/tables/${at(tables, request.table).id}?force=${request.force}`) : null;
    case 'addTable':
      return call('POST', `${event}/tables`, { label: 'New table', capacity: request.capacity });
    case 'runJob': {
      const response = await call('POST', `${event}/${request.path}`, { seed: request.seed, activateOnSuccess: request.activateOnSuccess });
      await backend.idle();
      return response;
    }
    case 'activate':
      return plans.length ? call('POST', `${event}/plans/${at(plans, request.plan).plan.id}/activate`, { acceptStale: request.acceptStale, restoreArchived: request.restoreArchived }) : null;
    case 'move':
      return tables.length ? adjust((seats) => ({ type: 'MOVE', guestId: at(seats, request.seat).guestId, toTableId: at(tables, request.table).id, toSeatNumber: request.seatNumber })) : null;
    case 'swap':
      return adjust((seats) => ({ type: 'SWAP', guestIdA: at(seats, request.seatA).guestId, guestIdB: at(seats, request.seatB).guestId }));
    case 'lock':
      return adjust((seats) => ({ type: 'TOGGLE_LOCK', guestId: at(seats, request.seat).guestId }));
    default:
      throw new Error(request.kind);
  }
}

async function readState({ must, event, snapshot }) {
  const { plans } = await must(200, 'GET', `${event}/plans?limit=100`);
  const [data, history, jobs] = [await snapshot(), (await must(200, 'GET', `${event}/history?limit=100`)).entries, (await must(200, 'GET', `${event}/jobs?limit=100`)).jobs];
  return { data, history, jobs, plans: await Promise.all(plans.map(({ id }) => must(200, 'GET', `${event}/plans/${id}`))) };
}

/** Reasons that follow from the event data and the plan alone, without the plan before it. */
const currentReasons = (assignments) =>
  assignments.map(({ explanations }) => explanations.filter(({ code }) => !['PRESERVED_FROM_PREVIOUS_PLAN', 'GENERAL_PLACEMENT'].includes(code)).map(({ code, message }) => [code, message]));

const seatingInput = ({ families, guests, relationships, tables }) => JSON.stringify([families, guests, relationships, tables]);
const ADJUSTMENTS = new Set(['move', 'swap', 'lock']);

/** Requests that came through, by kind and status, to prove that the sequences reach what they are meant to test. */
const seen = new Map();

const range = (length) => Array.from({ length }, (_, i) => i);

/**
 * Sequences that reach every outcome that the test below asks for, whatever seats the optimizer chooses. Random
 * sequences alone are not enough: now and then, none of them made the event infeasible.
 */
const FIXED_SEQUENCES = [
  // Only one guest has needs, so one of these two can take a free seat, and can swap with somebody.
  [
    0,
    [
      ...range(2).flatMap((seat) => range(3).flatMap((table) => range(6).map((i) => ({ kind: 'move', plan: 0, seat, table, seatNumber: i + 1 })))),
      ...range(2).flatMap((seatA) => range(10).map((seatB) => ({ kind: 'swap', plan: 0, seatA, seatB }))),
      { kind: 'lock', plan: 0, seat: 0 },
    ],
  ],
  // One of the two plans is the draft. Somebody sits at one of the tables. At the end, three seats are left.
  [
    1,
    [
      { kind: 'updateGuest', guest: 0, changes: { rsvpStatus: 'PENDING' } },
      { kind: 'rsvpBatch', guests: [0, 1, 2], status: 'CONFIRMED' },
      { kind: 'runJob', path: 'optimize', seed: 0, activateOnSuccess: false },
      ...range(2).map((plan) => ({ kind: 'activate', plan, acceptStale: true, restoreArchived: false })),
      ...range(3).map((table) => ({ kind: 'removeTable', table, force: false })),
      ...range(3).map((table) => ({ kind: 'updateTable', table, changes: { capacity: 1, wheelchairSlots: 0 } })),
      { kind: 'runJob', path: 'reoptimize', seed: 0, activateOnSuccess: true },
    ],
  ],
];

function expectCorrect(request, response, before, after) {
  const label = JSON.stringify({ request, status: response.status, error: response.body?.error });
  const isDone = response.status < 300;
  expect(response.status, label).toBeLessThan(500);
  expect(validateEventSnapshot(after.data).errors, label).toEqual([]);

  // A change of the seating input counts up the data version, and nothing else does.
  const hasNewInput = seatingInput(before.data) !== seatingInput(after.data);
  expect(after.data.event.dataVersion - before.data.event.dataVersion, label).toBe(hasNewInput ? 1 : 0);
  if (!isDone) expect(after, label).toEqual(before);

  // The active plan is the only active one, and every other request leaves it alone.
  const active = after.plans.filter(({ plan }) => plan.status === 'ACTIVE');
  expect(active.map(({ plan }) => plan.id), label).toEqual(after.data.event.activePlanId ? [after.data.event.activePlanId] : []);
  for (const { plan, assignments } of after.plans) {
    expect(assignments, label).toHaveLength(plan.expectedAssignmentCount);
    expect(plan.isStale, label).toBe(plan.inputDataVersion < after.data.event.dataVersion);
    const old = before.plans.find((p) => p.plan.id === plan.id);
    const isNew = !old;
    const baselineAssignments = after.plans.find((p) => p.plan.id === plan.parentPlanId)?.assignments;
    const wasActivated = plan.status === 'ACTIVE' && old?.plan.status !== 'ACTIVE';
    const wasAdjusted = !isNew && plan.version !== old.plan.version;
    if (wasAdjusted) expect(ADJUSTMENTS.has(request.kind), label).toBe(true);
    if (!isNew && !wasAdjusted) expect(assignments, label).toEqual(old.assignments);
    if (isNew || wasActivated || (wasAdjusted && request.kind !== 'lock')) {
      const { violations, scoreBreakdown } = validatePlan({ snapshot: after.data, assignments, mode: plan.sourceMode, weights: plan.scoreBreakdown.weights, baselineAssignments });
      expect(violations, label).toEqual([]);
      if (isNew || wasAdjusted) expect(plan.scoreBreakdown.total, label).toBeCloseTo(scoreBreakdown.total, 8);
    }
    // What a fresh plan says about families, friends, needs and locks is always true. That a guest was kept
    // in place refers to the previous plan as it was then, so it is compared only for a new plan.
    if (isNew) expectExplained({ snapshot: after.data, assignments, baselineAssignments });
    if (!plan.isStale) {
      expect(currentReasons(assignments), label).toEqual(specificReasons({ snapshot: after.data, assignments }).map((reasons) => reasons.map(([code, text]) => [code, `${text}.`])));
    }
  }

  // `AC-15`: one entry for every operation that has one.
  const added = after.history.length - before.history.length;
  const newPlans = after.plans.length - before.plans.length;
  const isRsvpChange = ['updateGuest', 'rsvpBatch'].includes(request.kind) && after.data.guests.some((g) => before.data.guests.find((old) => old.id === g.id)?.rsvpStatus !== g.rsvpStatus);
  const isAdjustment = after.plans.some(({ plan }) => before.plans.some((old) => old.plan.id === plan.id && old.plan.version !== plan.version));
  const isActivation = before.data.event.activePlanId !== after.data.event.activePlanId;
  expect(added, label).toBe(newPlans + [isRsvpChange, isAdjustment, isActivation].filter(Boolean).length);

  const [job] = after.jobs;
  if (request.kind === 'runJob' && isDone) {
    expect(['SUCCEEDED', 'INFEASIBLE', 'NO_SOLUTION_FOUND'], label).toContain(job.status);
    expect(newPlans, label).toBe(job.status === 'SUCCEEDED' ? 1 : 0);
  }
  const outcome = request.kind === 'runJob' && isDone ? job.status : isDone ? 'done' : response.body.error.code;
  seen.set(`${request.kind} ${outcome}`, (seen.get(`${request.kind} ${outcome}`) ?? 0) + 1);
}

test('any sequence of requests keeps the event consistent', async () => {
  await fc.assert(
    fc.asyncProperty(fc.nat(), fc.array(requestArbitrary, { minLength: 5, maxLength: 25 }), async (idSeed, requests) => {
      // Other IDs lead to other seatings. The seed is part of the input, so a failure can be repeated.
      const world = await createWorld({ backend: createTestBackend({ newId: createTestIds(idSeed) }) });
      await world.activatePlan();
      let state = await readState(world);
      for (const request of requests) {
        const writes = world.backend.writes();
        const response = await send(world, request, state);
        if (!response) continue;
        const next = await readState(world);
        expectCorrect(request, response, state, next);
        if (response.status >= 400) expect(world.backend.writes()).toBe(writes);
        state = next;
      }
    }),
    { numRuns: FIXED_SEQUENCES.length + 60, examples: FIXED_SEQUENCES },
  );
  // The sequences are only worth something if they get far enough.
  for (const outcome of ['updateGuest done', 'rsvpBatch done', 'runJob SUCCEEDED', 'runJob INFEASIBLE', 'activate done', 'move done', 'move HARD_CONSTRAINT_VIOLATION', 'swap done', 'lock done', 'updateTable done', 'removeTable TABLE_IN_ACTIVE_PLAN']) {
    expect(seen.get(outcome) ?? 0, `${outcome} in ${JSON.stringify([...seen].sort())}`).toBeGreaterThan(0);
  }
});
