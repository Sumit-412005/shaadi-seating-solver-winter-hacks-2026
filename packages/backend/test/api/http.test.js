/** What the router does with requests that do not reach a service, and with errors that no one expected. */
import { InternalInvariantError } from '@shaadi/domain';
import { beforeAll, describe, expect, test } from 'vitest';
import { ApiError } from '../../src/errors.js';
import { createRouter } from '../../src/handlers/http/router.js';
import { createHttpEvent, createLocalClient } from '../../src/local/httpEvent.js';
import { createLogger } from '../../src/utils/logger.js';
import { createTestBackend, createWorld, importId } from '../helpers/backend.js';

describe('requests that cannot be understood', () => {
  let world;
  beforeAll(async () => {
    world = await createWorld();
  });

  /** Send a body as it is, without turning it into JSON. */
  const sendRaw = async (url, body, { isBase64Encoded = false } = {}) => {
    const event = { ...createHttpEvent({ method: 'POST', url: `/api/v1${url}`, sub: 'planner' }), body, isBase64Encoded };
    const response = await world.backend.api(event);
    return { status: response.statusCode, body: JSON.parse(response.body) };
  };

  test.each([
    ['broken JSON', '{"name": "Asha Sharma", ', 'The request body is not valid JSON.'],
    ['a list', '[{"name":"Asha Sharma"}]', 'The request body must be a JSON object.'],
    ['a text', '"Asha Sharma"', 'The request body must be a JSON object.'],
    ['null', 'null', 'The request body must be a JSON object.'],
  ])('a body that is %s is a 400 that does not repeat the body', async (_label, body, message) => {
    const response = await sendRaw('/events', body);
    expect(response.status).toBe(400);
    expect(response.body.error).toEqual({ code: 'MALFORMED_REQUEST', message, details: [], requestId: expect.any(String) });
  });

  test('a body can be plain or base64, with any characters', async () => {
    const text = JSON.stringify({ name: 'शादी ❄', eventDate: '2026-12-20' });
    for (const [body, isBase64Encoded] of [[text, false], [Buffer.from(text).toString('base64'), true]]) {
      const response = await sendRaw('/events', body, { isBase64Encoded });
      expect(response.status).toBe(201);
      expect(response.body.event.name).toBe('शादी ❄');
    }
  });

  test('bodies are limited to 64 KB, and to 1 MB for an import', async () => {
    const { call, event } = world;
    const padding = (bytes) => ({ notes: 'x'.repeat(bytes) });
    for (const [url, bytes, limit] of [[`${event}/guests`, 64 * 1024, '64 KB'], [`${event}/import`, 1024 * 1024, '1024 KB']]) {
      const tooLarge = await call('POST', url, padding(bytes));
      expect(tooLarge.status).toBe(413);
      expect(tooLarge.body.error).toMatchObject({ code: 'PAYLOAD_TOO_LARGE', message: `The request body is larger than ${limit}.` });
      // Just below the limit, the request is read and fails for what is in it.
      expect((await call('POST', url, padding(bytes - 100))).status).toBe(422);
    }
  });

  test('unknown paths are a 404', async () => {
    const { call, event, backend } = world;
    for (const url of ['/nothing', '/', '/events/', `${event}/guests/`, `${event}/plans/active/extra`]) {
      const response = await call('GET', url);
      expect([url, response.status, response.body.error.code]).toEqual([url, 404, 'ROUTE_NOT_FOUND']);
    }
    const withoutBasePath = await backend.api(createHttpEvent({ method: 'GET', url: '/health' }));
    expect(withoutBasePath.statusCode).toBe(404);
  });

  test('a known path with another method is a 405 that names the allowed methods', async () => {
    const { call, event } = world;
    const response = await call('DELETE', `${event}/guests`);
    expect(response.status).toBe(405);
    expect(response.body.error.code).toBe('METHOD_NOT_ALLOWED');
    expect(response.headers.allow).toBe('GET, POST');
    expect((await call('PUT', event)).headers.allow).toBe('DELETE, GET, PATCH');
  });

  test('path parameters are decoded, and a wrong encoding is a 400', async () => {
    const { call, event, id } = world;
    const encoded = id.guest('g1').replace('_', '%5F');
    expect((await call('GET', `${event}/guests/${encoded}`)).body.guest.firstName).toBe('Asha');
    expect((await call('GET', `${event}/guests/%E0%A4%A`)).body.error.code).toBe('MALFORMED_REQUEST');
  });

  test('unknown, repeated and invalid query parameters are a 422 that lists all of them', async () => {
    const { call, event } = world;
    const response = await call('GET', `${event}/guests?rsvpStatus=MAYBE&requiresWheelchair=yes&wheelchair=true&search=a&search=b`);
    expect(response.status).toBe(422);
    expect(response.body.error.details).toEqual([
      { code: 'INVALID_PARAMETER', field: 'rsvpStatus', message: '"rsvpStatus" must be one of CONFIRMED, PENDING, DECLINED.' },
      { code: 'INVALID_PARAMETER', field: 'requiresWheelchair', message: '"requiresWheelchair" must be true or false.' },
      { code: 'UNKNOWN_PARAMETER', field: 'wheelchair', message: '"wheelchair" is not a parameter of this route.' },
      { code: 'REPEATED_PARAMETER', field: 'search', message: '"search" can only be given once.' },
    ]);
    for (const limit of ['0', '101', '-1', '1.5', 'ten', '']) {
      expect((await call('GET', `${event}/history?limit=${limit}`)).status, limit).toBe(422);
    }
    expect((await call('GET', `${event}/history?cursor=made-up`)).body.error.details).toMatchObject([{ code: 'INVALID_CURSOR' }]);
  });
});

describe('signing in', () => {
  test.each([
    ['no authorizer', {}],
    ['no claims', { authorizer: { jwt: {} } }],
    ['an empty subject', { authorizer: { jwt: { claims: { sub: '' } } } }],
    ['a subject that is not a text', { authorizer: { jwt: { claims: { sub: 7 } } } }],
  ])('%s is a 401, whatever the headers say', async (_label, context) => {
    const { api } = createTestBackend();
    const event = createHttpEvent({ method: 'GET', url: '/api/v1/events', headers: { authorization: 'Bearer abc', 'x-user-id': 'planner' } });
    const response = await api({ ...event, requestContext: { ...event.requestContext, ...context } });
    expect(response.statusCode).toBe(401);
    expect(JSON.parse(response.body).error.code).toBe('UNAUTHENTICATED');
  });

  test('another way to sign in can be injected, and it also guards every route', async () => {
    const { api } = createTestBackend({ authenticate: async () => ({ sub: 'from-elsewhere' }) });
    const response = await api(createHttpEvent({ method: 'GET', url: '/api/v1/events' }));
    expect(response.statusCode).toBe(200);
  });
});

describe('errors inside the server', () => {
  const secret = 'Cannot read table shaadi-prod for Asha Sharma';
  const thrown = { error: null };
  const logs = [];
  const api = createRouter({
    routes: [{ method: 'GET', path: '/fails', handle: () => { throw thrown.error; } }],
    logger: createLogger({ write: (line) => logs.push(JSON.parse(line)) }),
  });
  const call = createLocalClient(api, { sub: 'planner' });

  test.each([
    ['an unexpected error', new Error(secret)],
    ['a broken invariant', new InternalInvariantError(secret)],
    ['something that is not an error', { statusCode: 400, message: secret }],
  ])('%s reaches the client only as INTERNAL_ERROR, and the log in full', async (_label, error) => {
    logs.length = 0;
    thrown.error = error;
    const response = await call('GET', '/fails');
    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Something went wrong on the server. Try again later.', details: [], requestId: response.headers['x-request-id'] },
    });
    expect(logs[0]).toMatchObject({ level: 'error', message: 'The request failed.', requestId: response.headers['x-request-id'], route: '/fails', code: 'INTERNAL_ERROR' });
    if (error instanceof Error) expect(logs[0]).toMatchObject({ errorMessage: secret, stack: expect.stringContaining('http.test.js') });
  });

  test('an error that is made for the client keeps its code and details, also as a 500', async () => {
    thrown.error = new ApiError('The optimization could not be started.', { code: 'WORKFLOW_START_FAILED', statusCode: 500, details: { jobId: 'job_1' } });
    const response = await call('GET', '/fails');
    expect(response.status).toBe(500);
    expect(response.body.error).toMatchObject({ code: 'WORKFLOW_START_FAILED', details: [{ jobId: 'job_1' }] });
  });
});

test('a fixed path wins over a parameter, in any order of the routes', async () => {
  const route = (path) => ({ method: 'GET', path, public: true, handle: ({ params }) => ({ statusCode: 200, body: { path, params } }) });
  for (const paths of [['/plans/active', '/plans/{planId}'], ['/plans/{planId}', '/plans/active']]) {
    const call = createLocalClient(createRouter({ routes: paths.map(route), logger: createLogger({ level: 'silent' }) }));
    expect((await call('GET', '/plans/active')).body).toEqual({ path: '/plans/active', params: {} });
    expect((await call('GET', '/plans/pln_1')).body).toEqual({ path: '/plans/{planId}', params: { planId: 'pln_1' } });
  }
});

test('an import ID can be sent with or without its prefix', async () => {
  const { must, event } = await createWorld({ data: null });
  const { import: first } = await must(200, 'POST', `${event}/import`, { importId: importId(5) });
  const { import: second } = await must(200, 'POST', `${event}/import`, { importId: `imp_${importId(5)}` });
  expect(second).toEqual(first);
});
