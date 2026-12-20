import { DEFAULT_OPTIMIZER_BUDGET, DEFAULT_WEIGHTS } from '@shaadi/domain';
import { describe, expect, test } from 'vitest';
import { BUDGET_MAXIMA } from '../../src/config.js';
import { createTestBackend, createWorld } from '../helpers/backend.js';

const NEW_EVENT = { name: 'Winter wedding', eventDate: '2026-12-20' };

describe('creating an event', () => {
  test('returns the event with its defaults, and without internal fields', async () => {
    const call = createTestBackend().as('planner');
    const { status, body } = await call('POST', '/events', { ...NEW_EVENT, venueName: 'Snow Palace' });
    expect(status).toBe(201);
    expect(body.event).toEqual({
      id: expect.stringMatching(/^evt_[0-9A-HJKMNP-TV-Z]{26}$/),
      name: 'Winter wedding',
      eventDate: '2026-12-20',
      venueName: 'Snow Palace',
      defaultTableCapacity: 10,
      status: 'ACTIVE',
      activePlanId: null,
      dataVersion: 1,
      optimizerDefaults: { weights: DEFAULT_WEIGHTS, budget: DEFAULT_OPTIMIZER_BUDGET, seed: 20261218 },
      version: 1,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    expect((await call('GET', `/events/${body.event.id}`)).body).toEqual({ event: body.event, counts: { families: 0, guests: 0, relationships: 0, tables: 0 } });
  });

  test('budgets above the server maxima are reduced to them', async () => {
    const { getEvent } = await createWorld({ data: null, event: { optimizerDefaults: { budget: { restarts: 500, iterationsPerRestart: 10 } } } });
    expect((await getEvent()).optimizerDefaults.budget).toEqual({ ...DEFAULT_OPTIMIZER_BUDGET, restarts: BUDGET_MAXIMA.restarts, iterationsPerRestart: 10 });
  });

  test.each([
    ['nothing', {}, ['REQUIRED_FIELD name', 'REQUIRED_FIELD eventDate']],
    ['an empty name', { ...NEW_EVENT, name: '  ' }, ['INVALID_STRING name']],
    ['a name of 121 characters', { ...NEW_EVENT, name: 'x'.repeat(121) }, ['INVALID_STRING name']],
    ['a date in another format', { ...NEW_EVENT, eventDate: '20.12.2026' }, ['INVALID_DATE eventDate']],
    ['a day that does not exist', { ...NEW_EVENT, eventDate: '2026-02-30' }, ['INVALID_DATE eventDate']],
    ['a table capacity of 31', { ...NEW_EVENT, defaultTableCapacity: 31 }, ['INVALID_TABLE_CAPACITY defaultTableCapacity']],
    ['a misspelled field', { ...NEW_EVENT, venue: 'Snow Palace' }, ['UNKNOWN_FIELD venue']],
    ['fields of the server', { ...NEW_EVENT, ownerId: 'somebody', dataVersion: 9, activePlanId: 'pln_1' }, ['UNKNOWN_FIELD ownerId', 'UNKNOWN_FIELD dataVersion', 'UNKNOWN_FIELD activePlanId']],
    [
      'wrong optimizer defaults',
      { ...NEW_EVENT, optimizerDefaults: { seed: -1, speed: 2, budget: { restarts: 0 }, weights: { FULL: { 'SP-09': 1, 'SP-01': 101 }, TURBO: {} } } },
      [
        'UNKNOWN_FIELD optimizerDefaults.speed', 'UNKNOWN_FIELD optimizerDefaults.weights.TURBO', 'UNKNOWN_WEIGHT_KEY optimizerDefaults.weights.FULL.SP-09',
        'INVALID_WEIGHT_VALUE optimizerDefaults.weights.FULL.SP-01', 'INVALID_BUDGET optimizerDefaults.budget.restarts', 'INVALID_SEED optimizerDefaults.seed',
      ],
    ],
    ['optimizer defaults that are no object', { ...NEW_EVENT, optimizerDefaults: 'fast' }, ['INVALID_OPTIMIZER_DEFAULTS optimizerDefaults']],
  ])('%s is refused with every problem named', async (_label, input, expected) => {
    const backend = createTestBackend();
    const { status, body } = await backend.as('planner')('POST', '/events', input);
    expect(status).toBe(422);
    expect(body.error.code).toBe('INPUT_INVALID');
    expect(body.error.details.map(({ code, field }) => `${code} ${field}`)).toEqual(expected);
    expect(backend.writes()).toBe(0);
  });
});

test('a user sees their own events only, newest first and in pages', async () => {
  const backend = createTestBackend();
  const call = backend.as('planner');
  const create = async (client, name) => (await client('POST', '/events', { ...NEW_EVENT, name })).body.event;
  const events = [];
  for (const name of ['One', 'Two', 'Three']) events.push(await create(call, name));
  await create(backend.as('somebody-else'), 'Foreign');

  const first = (await call('GET', '/events?limit=2')).body;
  expect(first.events).toEqual([events[2], events[1]]);
  const second = (await call('GET', `/events?limit=2&cursor=${encodeURIComponent(first.nextCursor)}`)).body;
  expect(second).toEqual({ events: [events[0]], nextCursor: null });
});

describe('changing an event', () => {
  test('changes only what is given, counts the version, and leaves the seating data version alone', async () => {
    const { must, event, getEvent } = await createWorld();
    const before = await getEvent();
    const { event: after } = await must(200, 'PATCH', event, { version: before.version, name: 'Renamed', optimizerDefaults: { weights: { FULL: { 'SP-01': 5 } } } });
    expect(after).toEqual({
      ...before,
      name: 'Renamed',
      optimizerDefaults: { ...before.optimizerDefaults, weights: { ...before.optimizerDefaults.weights, FULL: { ...before.optimizerDefaults.weights.FULL, 'SP-01': 5 } } },
      version: before.version + 1,
      updatedAt: expect.any(String),
    });
    expect(after.dataVersion).toBe(before.dataVersion);
    expect(await getEvent()).toEqual(after);
  });

  test('a request without an effect writes nothing', async () => {
    const { must, event, getEvent, backend } = await createWorld();
    const before = await getEvent();
    const writes = backend.writes();
    expect((await must(200, 'PATCH', event, { version: before.version, name: before.name, optimizerDefaults: { seed: before.optimizerDefaults.seed } })).event).toEqual(before);
    expect(backend.writes()).toBe(writes);
  });

  test('an outdated version is a conflict that names the current one', async () => {
    const { must, refused, event } = await createWorld();
    await must(200, 'PATCH', event, { version: 1, name: 'First' });
    const error = await refused(409, 'VERSION_CONFLICT', 'PATCH', event, { version: 1, name: 'Second' });
    expect(error.details).toMatchObject([{ entityType: 'EVENT', currentVersion: 2 }]);
  });

  test('two changes of the same version at the same moment: one wins, the other is told', async () => {
    const { call, event, getEvent } = await createWorld();
    const results = await Promise.all(['A', 'B', 'C'].map((name) => call('PATCH', event, { version: 1, name })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect((await getEvent()).name).toBe(results.find((r) => r.status === 200).body.event.name);
  });

  test.each([
    ['no version', { name: 'X' }, 'INVALID_VERSION'],
    ['a read-only field', { version: 1, dataVersion: 5 }, 'UNKNOWN_FIELD'],
    ['an invalid value', { version: 1, name: null }, 'INVALID_STRING'],
  ])('%s is refused', async (_label, input, code) => {
    const { refused, event } = await createWorld({ data: null });
    expect((await refused(422, 'INPUT_INVALID', 'PATCH', event, input)).details).toMatchObject([{ code }]);
  });
});

test('the summary counts guests, needs, seats and relationships', async () => {
  const { must, event, activatePlan } = await createWorld();
  const { summary: before } = await must(200, 'GET', `${event}/summary`);
  expect(before).toMatchObject({
    guests: { totalGuests: 13, confirmedCount: 10, pendingCount: 2, declinedCount: 1, confirmedWheelchairAndWarm: 1 },
    families: { totalFamilies: 2 },
    tables: { totalTables: 3, totalCapacity: 18 },
    relationships: { conflicts: 1, friends: 1 },
    activePlan: null,
  });
  const { plan } = await activatePlan();
  expect((await must(200, 'GET', `${event}/summary`)).summary).toEqual({ ...before, activePlan: plan });
});

describe('deleting an event', () => {
  test('removes every record of it and nothing else', async () => {
    const backend = createTestBackend();
    const other = await createWorld({ backend });
    await other.activatePlan();
    const size = backend.table.size();
    const world = await createWorld({ backend });
    await world.activatePlan();
    await world.setRsvp({ g12: 'CONFIRMED' });
    await world.runJob('reoptimize');

    expect(await world.must(202, 'DELETE', world.event)).toEqual({ eventId: world.eventId, status: 'DELETING' });
    await world.refused(404, 'NOT_FOUND', 'GET', world.event);
    expect((await world.must(200, 'GET', '/events')).events.map((e) => e.id)).toEqual([other.eventId]);
    await backend.idle();
    expect(backend.table.size()).toBe(size);
    await world.refused(404, 'NOT_FOUND', 'DELETE', world.event);
    expect((await other.must(200, 'GET', `${other.event}/plans/active`)).assignments).toHaveLength(10);
  });

  test('can be repeated after the background work broke off', async () => {
    const { backend, must, event } = await createWorld();
    backend.faults.batchWrite = () => Promise.reject(new Error('Throttled'));
    await must(202, 'DELETE', event);
    await backend.idle();
    expect(backend.logs.at(-1)).toMatchObject({ level: 'error', message: 'Background work failed.' });
    expect(backend.table.size()).toBeGreaterThan(1);

    delete backend.faults.batchWrite;
    await must(202, 'DELETE', event);
    await backend.idle();
    expect(backend.table.size()).toBe(0);
  });
});
