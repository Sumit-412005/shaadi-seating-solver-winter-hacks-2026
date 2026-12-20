/** The local development server over real HTTP: sign-in, CORS, limits and errors. */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { readLocalUsers } from '../../src/local/localAuth.js';
import { createLocalServer } from '../../src/local/localServer.js';
import { createLogger } from '../../src/utils/logger.js';
import { createTestBackend } from '../helpers/backend.js';

const WEB_ORIGIN = 'http://localhost:5173';
const logger = createLogger({ level: 'silent' });

/** @returns {Promise<{ request: Function, close: () => Promise<void> }>} A server on a free port of this computer. */
async function startServer(api, users = new Map()) {
  const server = createLocalServer({ api, users, webOrigin: WEB_ORIGIN, logger });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  return {
    async request(method, url, { token, body, headers = {} } = {}) {
      const response = await fetch(base + url, {
        method,
        body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
        headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      });
      const text = await response.text();
      return { status: response.status, headers: response.headers, body: text === '' ? null : JSON.parse(text) };
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

describe('the local server', () => {
  let server;
  beforeAll(async () => {
    server = await startServer(createTestBackend().api, readLocalUsers('token-of-asha:asha,token-of-bela:bela'));
  });
  afterAll(() => server.close());

  const asha = (method, url, body) => server.request(method, url, { token: 'token-of-asha', body });

  test('serves requests with a body, a query string and any characters', async () => {
    const created = await asha('POST', '/events', { name: 'शादी ❄ Müller', eventDate: '2026-12-20' });
    expect(created.status).toBe(201);
    expect(created.headers.get('content-type')).toBe('application/json; charset=utf-8');
    const event = `/events/${created.body.event.id}`;
    expect((await asha('GET', event)).body.event.name).toBe('शादी ❄ Müller');
    await asha('POST', `${event}/guests`, { firstName: 'Žofie & Co', rsvpStatus: 'PENDING' });
    await asha('POST', `${event}/guests`, { firstName: 'Other' });
    expect((await asha('GET', `${event}/guests?search=${encodeURIComponent('žofie &')}`)).body.guests.map((g) => g.firstName)).toEqual(['Žofie & Co']);
    const family = (await asha('POST', `${event}/families`, { name: 'Rao' })).body.family;
    expect(await asha('DELETE', `${event}/families/${family.id}`)).toMatchObject({ status: 204, body: null });
  });

  test('knows its users only by their tokens', async () => {
    const { body } = await asha('POST', '/events', { name: 'Of Asha', eventDate: '2026-12-20' });
    const url = `/events/${body.event.id}`;
    const status = async (options) => (await server.request('GET', url, options)).status;
    expect(await status({ token: 'token-of-asha' })).toBe(200);
    expect(await status({ token: 'token-of-bela' })).toBe(403);
    expect(await status({ token: 'asha' })).toBe(401);
    expect(await status({})).toBe(401);
    expect(await status({ headers: { 'x-user': 'asha', 'x-amzn-oidc-identity': 'asha' } })).toBe(401);
    expect((await server.request('GET', '/health')).status).toBe(200);
  });

  test('lets only the web app read its answers', async () => {
    const preflight = await server.request('OPTIONS', '/events', { headers: { origin: WEB_ORIGIN, 'access-control-request-method': 'POST' } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe(WEB_ORIGIN);
    expect(preflight.headers.get('access-control-allow-methods')).toBe('GET, POST, PATCH, DELETE');
    expect(preflight.headers.get('access-control-allow-headers')).toBe('authorization, content-type');
    // Errors need the header as well, or the web app could not show them.
    for (const response of [await server.request('GET', '/health'), await server.request('GET', '/events'), await asha('GET', '/nothing')]) {
      expect(response.headers.get('access-control-allow-origin')).toBe(WEB_ORIGIN);
      expect(response.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  test('refuses broken and very large bodies', async () => {
    expect(await server.request('POST', '/events', { token: 'token-of-asha', body: '{' })).toMatchObject({ status: 400, body: { error: { code: 'MALFORMED_REQUEST' } } });
    expect((await asha('POST', '/events', { name: 'x'.repeat(70 * 1024) })).status).toBe(413);
    const huge = await server.request('POST', '/events', { token: 'token-of-asha', body: 'x'.repeat(11 * 1024 * 1024) }).catch((error) => error);
    // The server stops reading. Either its answer gets through, or the client notices the closed connection while it is still sending.
    if (huge instanceof Error) expect(huge.message).toBe('fetch failed');
    else expect(huge).toMatchObject({ status: 413, body: { error: { code: 'PAYLOAD_TOO_LARGE' } } });
    expect((await server.request('GET', '/health')).status).toBe(200);
  });
});

test('an API that throws is a neutral 500, and the server goes on', async () => {
  let isBroken = true;
  const server = await startServer(async () => {
    if (isBroken) throw new Error('Secret detail');
    return { statusCode: 200, headers: {}, body: '{}' };
  });
  const { status, body } = await server.request('GET', '/events');
  expect(status).toBe(500);
  expect(body.error).toMatchObject({ code: 'INTERNAL_ERROR', message: 'Something went wrong on the server. Try again later.' });
  isBroken = false;
  expect((await server.request('GET', '/events')).status).toBe(200);
  await server.close();
});
