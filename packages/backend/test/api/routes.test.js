/**
 * Every route of the API: a successful request, and the guard in front of it. The first test fails when a
 * route is added without a case here.
 */
import { beforeEach, describe, expect, test } from 'vitest';
import { createRoutes } from '../../src/handlers/http/routes/index.js';
import { createWorld, importId } from '../helpers/backend.js';

const ROUTES = createRoutes({});
const nameOf = ({ method, path }) => `${method} ${path}`;

let world;
let plan;

beforeEach(async () => {
  world = await createWorld();
  plan = (await world.activatePlan()).plan;
});

const versionOfFirst = { version: 1 };
const E = '/events/{eventId}';

/**
 * A valid request for each route: URL parameters, body, expected status and the keys of the response.
 * `body` is a function when it needs the world.
 */
const CASES = {
  'GET /health': { status: 200, keys: ['status'] },
  'GET /events': { status: 200, keys: ['events', 'nextCursor'] },
  'POST /events': { body: { name: 'Second event', eventDate: '2027-01-10' }, status: 201, keys: ['event'] },
  [`GET ${E}`]: { status: 200, keys: ['counts', 'event'] },
  [`PATCH ${E}`]: { body: { ...versionOfFirst, venueName: 'Snow Palace' }, status: 200, keys: ['event'] },
  [`DELETE ${E}`]: { status: 202, keys: ['eventId', 'status'] },
  [`GET ${E}/summary`]: { status: 200, keys: ['summary'] },

  [`GET ${E}/families`]: { status: 200, keys: ['families'] },
  [`POST ${E}/families`]: { body: { name: 'Verma' }, status: 201, keys: ['family'] },
  [`GET ${E}/families/{familyId}`]: { status: 200, keys: ['family', 'members'] },
  [`PATCH ${E}/families/{familyId}`]: { body: { ...versionOfFirst, name: 'Sharma-Rao' }, status: 200, keys: ['family'] },
  [`DELETE ${E}/families/{familyId}`]: { status: 204 },
  [`POST ${E}/families/{familyId}/members`]: { body: () => ({ add: [{ guestId: world.id.guest('g10'), version: 1 }] }), status: 200, keys: ['family', 'guests'] },

  [`GET ${E}/guests`]: { status: 200, keys: ['guests'] },
  [`POST ${E}/guests`]: { body: { firstName: 'Nina' }, status: 201, keys: ['guest'] },
  [`GET ${E}/guests/{guestId}`]: { status: 200, keys: ['guest'] },
  [`PATCH ${E}/guests/{guestId}`]: { body: { ...versionOfFirst, lastName: 'Rao' }, status: 200, keys: ['guest'] },
  [`DELETE ${E}/guests/{guestId}`]: { status: 204 },
  [`POST ${E}/guests/rsvp`]: {
    body: () => ({ updates: [{ guestId: world.id.guest('g12'), rsvpStatus: 'CONFIRMED', version: 1 }] }),
    status: 200,
    keys: ['guests', 'impact'],
  },

  [`GET ${E}/relationships`]: { status: 200, keys: ['relationships'] },
  [`POST ${E}/relationships`]: { body: () => ({ guestIdA: world.id.guest('g9'), guestIdB: world.id.guest('g10'), type: 'FRIEND' }), status: 201, keys: ['relationship'] },
  [`GET ${E}/relationships/{relationshipId}`]: { status: 200, keys: ['relationship'] },
  [`PATCH ${E}/relationships/{relationshipId}`]: { body: { ...versionOfFirst, notes: 'Old quarrel' }, status: 200, keys: ['relationship'] },
  [`DELETE ${E}/relationships/{relationshipId}`]: { status: 204 },

  [`GET ${E}/tables`]: { status: 200, keys: ['tables'] },
  [`POST ${E}/tables`]: { body: { label: 'Table 9' }, status: 201, keys: ['table'] },
  [`GET ${E}/tables/{tableId}`]: { status: 200, keys: ['table'] },
  [`PATCH ${E}/tables/{tableId}`]: { body: { ...versionOfFirst, label: 'Head table' }, status: 200, keys: ['table'] },
  [`DELETE ${E}/tables/{tableId}`]: { query: '?force=true', status: 204 },

  [`POST ${E}/import`]: { body: { importId: importId(2), families: [{ externalId: 'rao', name: 'Rao' }] }, status: 200, keys: ['import'] },
  [`POST ${E}/import/sample`]: { body: {}, status: 200, keys: ['import'] },
  [`GET ${E}/imports/{importId}`]: { status: 200, keys: ['import'] },

  [`POST ${E}/feasibility`]: { body: {}, status: 200, keys: ['inputDataVersion', 'report'] },
  [`POST ${E}/optimize`]: { body: {}, status: 202, keys: ['job'] },
  [`POST ${E}/reoptimize`]: { body: {}, status: 202, keys: ['job'] },
  [`GET ${E}/jobs`]: { status: 200, keys: ['jobs', 'nextCursor'] },
  [`GET ${E}/jobs/{jobId}`]: { status: 200, keys: ['job'] },

  [`GET ${E}/plans`]: { status: 200, keys: ['nextCursor', 'plans'] },
  [`GET ${E}/plans/active`]: { status: 200, keys: ['assignments', 'plan'] },
  [`GET ${E}/plans/{planId}`]: { status: 200, keys: ['assignments', 'plan'] },
  [`GET ${E}/plans/{planId}/assignments`]: { status: 200, keys: ['assignments', 'planId', 'planVersion'] },
  [`GET ${E}/plans/{planId}/diff`]: { query: () => `?baselinePlanId=${plan.id}`, status: 200, keys: ['baselinePlanId', 'details', 'planId', 'summary'] },
  [`POST ${E}/plans/{planId}/validate`]: {
    status: 200,
    keys: [
      'currentDataVersion', 'inputDataVersion', 'inputErrors', 'isComplete', 'isStale', 'isValid', 'planId', 'planVersion', 'scoreBreakdown', 'validationSummary',
      'violationCounts', 'violations',
    ],
  },
  [`POST ${E}/plans/{planId}/activate`]: { body: {}, status: 200, keys: ['plan'] },
  [`POST ${E}/plans/{planId}/adjustments`]: {
    body: () => ({ type: 'TOGGLE_LOCK', guestId: world.id.guest('g1'), planVersion: 1 }),
    status: 200,
    keys: ['affectedTableIds', 'diffSummary', 'planId', 'planVersion', 'scoreBreakdown', 'updatedAssignments', 'validationSummary'],
  },

  [`GET ${E}/history`]: { status: 200, keys: ['entries', 'nextCursor'] },
};

/** The request of a case, for the event of the world or for another one. */
function requestOf(name, eventId = world.eventId) {
  const [method, path] = name.split(' ');
  const { id } = world;
  const params = {
    eventId,
    familyId: id.family('sharma'),
    guestId: id.guest('g1'),
    relationshipId: id.relationship('g2', 'g5'),
    tableId: id.table('t1'),
    importId: `imp_${importId(1)}`,
    jobId: plan.jobId,
    planId: plan.id,
  };
  const { query = '', body } = CASES[name];
  const valueOf = (value) => (typeof value === 'function' ? value() : value);
  return [method, path.replace(/\{(\w+)\}/g, (_, param) => params[param]) + valueOf(query), valueOf(body)];
}

test('there is a case for every route, and no other', () => {
  expect(Object.keys(CASES).sort()).toEqual(ROUTES.map(nameOf).sort());
});

test('the health check is the only route that works without signing in', () => {
  expect(ROUTES.filter((route) => route.public).map(nameOf)).toEqual(['GET /health']);
});

describe.each(Object.keys(CASES))('%s', (name) => {
  const { status, keys } = CASES[name];
  const isPublic = name === 'GET /health';
  const isEventScoped = name.includes('{eventId}');

  test(`answers ${status}${isPublic ? '' : ', but only to the signed-in owner'}`, async () => {
    const { backend, call } = world;
    if (!isPublic) await world.refused(401, 'UNAUTHENTICATED', ...requestOf(name), backend.as(undefined));
    if (isEventScoped) {
      await world.refused(403, 'FORBIDDEN', ...requestOf(name), backend.as('somebody-else'));
      await world.refused(404, 'NOT_FOUND', ...requestOf(name, 'evt_00000000000000000000000000'));
      await world.refused(404, 'NOT_FOUND', ...requestOf(name, 'not-an-id'));
    }
    const response = await call(...requestOf(name));
    expect(response.status, JSON.stringify(response.body)).toBe(status);
    expect(response.body && Object.keys(response.body).sort()).toEqual(keys ?? null);
    expect(response.headers).toMatchObject({ 'cache-control': 'no-store', 'x-request-id': expect.any(String) });
    expect(JSON.stringify(response.body)).not.toContain('"ownerId"');
    await backend.idle();
  });
});

test('an event that is being deleted is gone for every route but the deletion itself', async () => {
  const { backend, eventId, refused, must, event } = world;
  await backend.repositories.events.markDeleting(eventId, { now: '2026-12-18T12:00:00.000Z' });
  for (const name of Object.keys(CASES).filter((route) => route.includes('{eventId}') && route !== `DELETE ${E}`)) {
    await refused(404, 'NOT_FOUND', ...requestOf(name));
  }
  await must(202, 'DELETE', event);
});
