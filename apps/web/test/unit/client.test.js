import { describe, expect, test, vi } from 'vitest';
import { createApiClient } from '../../src/api/client.js';

const answer = (status, body) => new Response(body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body), { status });

function setUp(...answers) {
  const fetch = vi.fn(async () => {
    const next = answers.shift();
    if (next instanceof Error) throw next;
    return next;
  });
  const onSessionExpired = vi.fn();
  const getAccessToken = vi.fn(async ({ forceRefresh } = {}) => (forceRefresh ? 'new-token' : 'token'));
  return { fetch, onSessionExpired, getAccessToken, request: createApiClient({ baseUrl: 'https://api.example.com/api/v1', getAccessToken, onSessionExpired, fetch, retryDelayMs: 1 }) };
}

test('a request has the token, the query and the body as JSON', async () => {
  const { fetch, request } = setUp(answer(200, { guests: [] }));
  expect(await request('POST', '/events/evt_1/guests', { query: { limit: 5, cursor: undefined, search: 'a&b' }, body: { firstName: 'Ä' } })).toEqual({ guests: [] });
  const [address, options] = fetch.mock.calls[0];
  expect(address).toBe('https://api.example.com/api/v1/events/evt_1/guests?limit=5&search=a%26b');
  expect(options).toMatchObject({ method: 'POST', headers: { authorization: 'Bearer token', 'content-type': 'application/json' }, body: '{"firstName":"Ä"}' });
});

test('an empty answer is null', async () => {
  expect(await setUp(answer(202)).request('DELETE', '/events/evt_1')).toBeNull();
});

describe('whether a change may have been stored although the request failed', () => {
  const LOOK = 'Look whether the change is there before you try again.';
  const envelope = (code) => ({ error: { code, message: 'A text of the backend.', details: null, requestId: 'r' } });
  const failureOf = async (method, reply, options = { body: {} }) => setUp(...[1, 2, 3].map(() => (reply instanceof Error ? reply : reply.clone()))).request(method, '/x', options).catch((error) => error);

  test.each([
    ['no connection', new TypeError('Failed to fetch'), 0],
    ['an error of the gateway', answer(503, { message: 'Service Unavailable' }), 503],
    ['a gateway that answers with a page', answer(504, '<html>'), 504],
    ['an unexpected error of the backend', answer(500, envelope('INTERNAL_ERROR')), 500],
  ])('%s leaves it open for a write, and the text says so', async (_label, reply, status) => {
    for (const method of ['POST', 'PATCH', 'DELETE']) expect(await failureOf(method, reply)).toMatchObject({ name: 'ApiError', status, isUncertain: true, message: expect.stringContaining(LOOK) });
  });

  test('an answer that cannot be read leaves it open too', async () => {
    expect(await failureOf('POST', answer(201, '<html>'))).toMatchObject({ code: 'INVALID_ANSWER', isUncertain: true });
  });

  test.each([
    [400, 'MALFORMED_REQUEST'],
    [404, 'NOT_FOUND'],
    [409, 'VERSION_CONFLICT'],
    [422, 'INPUT_INVALID'],
    [500, 'WORKFLOW_START_FAILED'],
  ])('%i %s is certain, and has the text of the backend', async (status, code) => {
    expect(await failureOf('POST', answer(status, envelope(code)))).toMatchObject({ status, code, isUncertain: false, message: 'A text of the backend.' });
  });

  test('too many requests: nothing was done', async () => {
    expect(await failureOf('POST', answer(429, { message: 'Too Many Requests' }))).toMatchObject({ code: 'THROTTLED', isUncertain: false });
  });

  test.each([['GET', undefined], ['POST', { body: {}, isRead: true }]])('%s that only reads can be repeated', async (method, options) => {
    for (const reply of [new TypeError('Failed to fetch'), answer(503, 'gateway'), answer(500, envelope('INTERNAL_ERROR')), answer(200, '<html>')]) {
      const failure = await failureOf(method, reply, options);
      expect(failure).toMatchObject({ name: 'ApiError', isUncertain: false });
      expect(failure.message).not.toContain(LOOK);
    }
    expect(await setUp(answer(503, 'gateway'), answer(200, { ok: 1 })).request(method, '/x', options)).toEqual({ ok: 1 });
  });

  test('a session that ends before anything is sent is certain', async () => {
    expect(await failureOf('POST', answer(401, { message: 'Unauthorized' }))).toMatchObject({ code: 'SESSION_EXPIRED', isUncertain: false });
  });
});

test.each([
  [400, 'VALIDATION', 'The body is not valid.'],
  [403, 'FORBIDDEN', 'No.'],
  [404, 'NOT_FOUND', 'The event does not exist.'],
  [409, 'VERSION_CONFLICT', 'The guest has changed.'],
  [422, 'INPUT_INVALID', 'The capacity is too small.'],
  [500, 'INTERNAL', 'Something went wrong.'],
])('%i becomes an error with the code, text and details of the backend', async (status, code, message) => {
  const { fetch, request } = setUp(answer(status, { error: { code, message, details: [{ message: 'x' }], requestId: 'req-1' } }));
  await expect(request('POST', '/x', { body: {} })).rejects.toMatchObject({ name: 'ApiError', status, code, message, details: [{ message: 'x' }], requestId: 'req-1' });
  expect(fetch).toHaveBeenCalledOnce();
});

describe('the session', () => {
  test('a refused token is renewed once, and the request is repeated', async () => {
    const { fetch, request, onSessionExpired } = setUp(answer(401, { message: 'Unauthorized' }), answer(200, { ok: true }));
    expect(await request('POST', '/x', { body: {} })).toEqual({ ok: true });
    expect(fetch.mock.calls.map(([, { headers }]) => headers.authorization)).toEqual(['Bearer token', 'Bearer new-token']);
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  test('a second refusal ends it', async () => {
    const { fetch, request, onSessionExpired } = setUp(answer(401, { message: 'Unauthorized' }), answer(401, { message: 'Unauthorized' }));
    await expect(request('GET', '/x')).rejects.toMatchObject({ status: 401, code: 'SESSION_EXPIRED' });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(onSessionExpired).toHaveBeenCalledOnce();
  });

  test('without a token nothing is sent', async () => {
    const { fetch, getAccessToken, request, onSessionExpired } = setUp();
    getAccessToken.mockResolvedValue(null);
    await expect(request('GET', '/x')).rejects.toMatchObject({ status: 401 });
    expect(fetch).not.toHaveBeenCalled();
    expect(onSessionExpired).toHaveBeenCalledOnce();
  });

  test('a connection that is lost while renewing the token does not end it', async () => {
    const { getAccessToken, request, onSessionExpired } = setUp();
    getAccessToken.mockRejectedValue(new Error('offline'));
    await expect(request('GET', '/x')).rejects.toMatchObject({ status: 0, code: 'NETWORK' });
    expect(onSessionExpired).not.toHaveBeenCalled();
  });
});

describe('repeating', () => {
  test('too many requests: again after a pause, also when writing, because nothing was done', async () => {
    const { fetch, request } = setUp(answer(429, { message: 'Too Many Requests' }), answer(201, { ok: true }));
    expect(await request('POST', '/x', { body: {} })).toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test('it gives up after two more attempts', async () => {
    const { fetch, request } = setUp(...[1, 2, 3].map(() => answer(429, { message: 'Too Many Requests' })));
    await expect(request('GET', '/x')).rejects.toMatchObject({ status: 429, code: 'THROTTLED' });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  test('reading is repeated after an unavailable server, writing is not', async () => {
    expect(await setUp(answer(503, 'gateway'), answer(200, { ok: 1 })).request('GET', '/x')).toEqual({ ok: 1 });
    const write = setUp(answer(503, 'gateway'), answer(200, {}));
    await expect(write.request('POST', '/x', { body: {} })).rejects.toMatchObject({ status: 503 });
    expect(write.fetch).toHaveBeenCalledOnce();
  });

  test('no connection', async () => {
    const write = setUp(new TypeError('Failed to fetch'));
    await expect(write.request('PATCH', '/x', { body: {} })).rejects.toMatchObject({ status: 0, code: 'NETWORK', message: expect.stringContaining('Check your connection') });
    expect(await setUp(new TypeError('Failed to fetch'), answer(200, { ok: 1 })).request('GET', '/x')).toEqual({ ok: 1 });
  });

  test('a request that the screen has cancelled is neither repeated nor translated', async () => {
    const controller = new AbortController();
    const fetch = vi.fn(async () => {
      controller.abort();
      throw controller.signal.reason;
    });
    const request = createApiClient({ baseUrl: 'https://x', getAccessToken: async () => 't', onSessionExpired: () => {}, fetch });
    await expect(request('GET', '/x', { signal: controller.signal })).rejects.toHaveProperty('name', 'AbortError');
    expect(fetch).toHaveBeenCalledOnce();
  });

  test('an answer that is not JSON', async () => {
    await expect(setUp(answer(200, '<html>')).request('GET', '/x')).rejects.toMatchObject({ code: 'INVALID_ANSWER' });
  });
});
