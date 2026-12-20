/**
 * What can stand in a request body. Each value of each body is replaced by values of every other kind that
 * JSON can have. Whatever it is, the API answers with an error of its contract, and a refused request changes
 * nothing. If it accepts the value, the stored data are still valid.
 */
import { validateEventSnapshot } from '@shaadi/domain';
import { describe, expect, test } from 'vitest';
import { createRoutes } from '../../src/handlers/http/routes/index.js';
import { createWorld, importId } from '../helpers/backend.js';

/** `undefined` stands for a value that is not there. `String()` fails for the last two. */
const VALUES = [undefined, null, true, 0, -1, 1.5, '', 'x', '\u200b', '\ud83d', [], {}, { toString: 1 }, [{ toString: 1 }]];

const E = '/events/{eventId}';
const EVENT = { name: 'Haldi', eventDate: '2027-01-10', venueName: 'Snow Palace', defaultTableCapacity: 8 };
const BUDGET = { restarts: 1, iterationsPerRestart: 10, incrementalIterations: 10, plateauIterations: 10, maxRepairSteps: 10 };
const OPTIONS = { seed: 1, weights: { 'SP-01': 1 }, budget: BUDGET, preserveLocked: true, activateOnSuccess: true };
const FAMILY = { name: 'Rao', side: 'BRIDE', colorTag: 'rose' };
const GUEST = { firstName: 'Nina', lastName: 'Rao', rsvpStatus: 'CONFIRMED', requiresWheelchair: true, requiresWarmSeating: true, preferredZone: 'WARM', vipTier: 'VIP', dietaryNotes: 'No nuts' };
const TABLE = { label: 'Table 9', capacity: 8, wheelchairSlots: 2, zone: 'WARM', shape: 'ROUND', positionX: 1, positionY: 2 };

/** A complete and valid body for every route that has one. A suffix tells apart the kinds of one route. */
const BODIES = {
  'POST /events': () => ({ ...EVENT, optimizerDefaults: { weights: { FULL: { 'SP-01': 1 }, INCREMENTAL: { 'SP-05': 1 } }, budget: BUDGET, seed: 1 } }),
  [`PATCH ${E}`]: () => ({ version: 1, ...EVENT, optimizerDefaults: { weights: { FULL: { 'SP-01': 1 } }, budget: BUDGET, seed: 1 } }),
  [`POST ${E}/families`]: () => FAMILY,
  [`PATCH ${E}/families/{familyId}`]: () => ({ version: 1, ...FAMILY }),
  [`POST ${E}/families/{familyId}/members`]: ({ id }) => ({ add: [{ guestId: id.guest('g10'), version: 1 }], remove: [{ guestId: id.guest('g2'), version: 1 }] }),
  [`POST ${E}/guests`]: ({ id }) => ({ ...GUEST, familyId: id.family('patel') }),
  [`PATCH ${E}/guests/{guestId}`]: ({ id }) => ({ version: 1, ...GUEST, familyId: id.family('patel') }),
  [`POST ${E}/guests/rsvp`]: ({ id }) => ({ updates: [{ guestId: id.guest('g12'), rsvpStatus: 'CONFIRMED', version: 1 }, { guestId: id.guest('g5'), rsvpStatus: 'DECLINED', version: 1 }] }),
  [`POST ${E}/relationships`]: ({ id }) => ({ guestIdA: id.guest('g9'), guestIdB: id.guest('g10'), type: 'FRIEND', priority: 2, notes: 'School' }),
  [`PATCH ${E}/relationships/{relationshipId}`]: () => ({ version: 1, type: 'FRIEND', priority: 1, notes: 'School' }),
  [`POST ${E}/tables`]: () => TABLE,
  [`PATCH ${E}/tables/{tableId}`]: () => ({ version: 1, ...TABLE }),
  [`POST ${E}/import`]: () => ({
    importId: importId(2),
    families: [{ externalId: 'rao', ...FAMILY }],
    tables: [{ externalId: 't9', ...TABLE }],
    guests: [{ externalId: 'nina', familyExternalId: 'rao', ...GUEST }, { externalId: 'om', firstName: 'Om' }],
    relationships: [{ guestExternalIdA: 'nina', guestExternalIdB: 'om', type: 'CONFLICT', priority: null, notes: 'Cricket' }],
  }),
  [`POST ${E}/import/sample`]: () => ({ importId: importId(3), seed: 1 }),
  [`POST ${E}/optimize`]: () => OPTIONS,
  [`POST ${E}/reoptimize`]: ({ plan }) => ({ ...OPTIONS, mode: 'INCREMENTAL', baselinePlanId: plan.id }),
  [`POST ${E}/plans/{planId}/activate`]: () => ({ planVersion: 1, acceptStale: true, restoreArchived: true }),
  [`POST ${E}/plans/{planId}/adjustments`]: ({ id }) => ({ type: 'MOVE', planVersion: 1, guestId: id.guest('g10'), toTableId: id.table('t3'), toSeatNumber: 6 }),
  [`POST ${E}/plans/{planId}/adjustments (swap)`]: ({ id }) => ({ type: 'SWAP', planVersion: 1, guestIdA: id.guest('g3'), guestIdB: id.guest('g4') }),
  [`POST ${E}/plans/{planId}/adjustments (lock)`]: ({ id }) => ({ type: 'TOGGLE_LOCK', planVersion: 1, guestId: id.guest('g10'), isLocked: true }),
};

/** Routes without a body. They are not asked for one, whatever the client sends. */
const WITHOUT_BODY = [`POST ${E}/feasibility`, `POST ${E}/plans/{planId}/validate`];

/** The way to the whole body and to each value in it, as a list of keys. */
function* pathsOf(value, path = []) {
  yield path;
  if (typeof value === 'object' && value !== null) for (const key of Object.keys(value)) yield* pathsOf(value[key], [...path, key]);
}

function withValue(target, [key, ...rest], value) {
  if (key === undefined) return value;
  const copy = Array.isArray(target) ? [...target] : { ...target };
  if (rest.length === 0 && value === undefined) delete copy[key];
  else copy[key] = withValue(copy[key], rest, value);
  return Array.isArray(copy) ? copy.filter((_entry, index) => index in copy) : copy;
}

async function createStart(name) {
  const world = await createWorld();
  const { plan } = await world.activatePlan();
  const { id } = world;
  const params = { eventId: world.eventId, familyId: id.family('sharma'), guestId: id.guest('g1'), relationshipId: id.relationship('g2', 'g5'), tableId: id.table('t1'), planId: plan.id };
  const [method, path] = name.split(' ');
  return { ...world, request: [method, path.replace(/\{(\w+)\}/g, (_, param) => params[param])], body: BODIES[name]({ ...world, plan }) };
}

test('every route with a body is covered', () => {
  const routes = createRoutes({}).filter(({ method }) => ['POST', 'PATCH', 'PUT'].includes(method)).map(({ method, path }) => `${method} ${path}`);
  expect([...new Set([...Object.keys(BODIES).map((name) => name.replace(/ \(.*/, '')), ...WITHOUT_BODY])].sort()).toEqual(routes.sort());
});

describe.each(Object.keys(BODIES))('%s', (name) => {
  test('refuses or accepts any value, and never fails', async () => {
    let world = await createStart(name);
    expect((await world.call(...world.request, world.body)).status, 'the complete body').toBeLessThan(300);
    await world.backend.idle();

    world = await createStart(name);
    for (const path of [...pathsOf(world.body)]) {
      for (const value of VALUES) {
        const label = `${path.join('.') || 'body'} = ${JSON.stringify(value)}`;
        const writes = world.backend.writes();
        const { status, body } = await world.call(...world.request, withValue(world.body, path, value));
        if (status >= 300) {
          expect([400, 404, 409, 422], `${label} → ${status} ${body.error.code}`).toContain(status);
          expect(world.backend.writes(), label).toBe(writes);
          continue;
        }
        await world.backend.idle();
        expect(validateEventSnapshot(await world.snapshot()).errors, label).toEqual([]);
        expect((await world.must(200, 'GET', `${world.event}/jobs`)).jobs.filter((job) => job.status === 'FAILED'), label).toEqual([]);
        world = await createStart(name);
      }
    }
  });
});

describe('a name that no one can see', () => {
  const INVISIBLE = '\u200b\u2060\ufeff';

  test.each([
    ['an event', 'POST', '/events', { ...EVENT, name: INVISIBLE }, 'name'],
    ['a family', 'POST', `${E}/families`, { name: INVISIBLE }, 'name'],
    ['a guest', 'POST', `${E}/guests`, { firstName: INVISIBLE }, 'firstName'],
    ['a table', 'POST', `${E}/tables`, { label: INVISIBLE }, 'label'],
    ['a family of an import', 'POST', `${E}/import`, { importId: importId(2), families: [{ externalId: 'a', name: INVISIBLE }] }, 'name'],
    ['a row of an import', 'POST', `${E}/import`, { importId: importId(2), tables: [{ externalId: INVISIBLE, label: 'T' }] }, 'externalId'],
  ])('%s cannot have one', async (_label, method, path, body, field) => {
    const { eventId, refused } = await createWorld();
    const { details } = await refused(422, 'INPUT_INVALID', method, path.replace('{eventId}', eventId), body);
    expect(details.map((detail) => detail.field)).toEqual([field]);
  });

  test('a name in any script keeps its joiners and emoji', async () => {
    const { must, event } = await createWorld();
    for (const name of ['क्‍ष', 'نیما‌زاده', '👩‍👩‍👧']) {
      const { guest } = await must(201, 'POST', `${event}/guests`, { firstName: name, lastName: name });
      expect((await must(200, 'GET', `${event}/guests/${guest.id}`)).guest).toMatchObject({ firstName: name, lastName: name });
    }
  });
});
