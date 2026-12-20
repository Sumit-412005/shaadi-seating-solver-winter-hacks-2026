import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { payloadTooLarge } from '../errors.js';
import { errorReply, toHttpResponse } from '../utils/httpResponse.js';
import { errorFields } from '../utils/logger.js';
import { createHttpEvent } from './httpEvent.js';
import { userOf } from './localAuth.js';

/** API Gateway takes at most 10 MB. The limits of the routes are lower, and the router checks them. */
const MAX_REQUEST_BYTES = 10 * 1024 * 1024;

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_REQUEST_BYTES) throw payloadTooLarge(MAX_REQUEST_BYTES);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * An HTTP server in front of the API, for development. It does what API Gateway does in AWS: it identifies
 * the user, answers CORS preflights and turns each request into an event. It must not be reachable from
 * other machines, so `listen` it on 127.0.0.1.
 *
 * @param {{
 *   api: (event: object) => Promise<object>, users: Map<string, string>, webOrigin: string,
 *   logger: ReturnType<typeof import('../utils/logger.js').createLogger>
 * }} options  `webOrigin`: the only web page whose scripts may use this server.
 */
export function createLocalServer({ api, users, webOrigin, logger }) {
  const corsHeaders = { 'access-control-allow-origin': webOrigin, 'access-control-expose-headers': 'x-request-id', vary: 'origin' };
  const preflightHeaders = {
    ...corsHeaders,
    'access-control-allow-methods': 'GET, POST, PATCH, DELETE',
    'access-control-allow-headers': 'authorization, content-type',
    'access-control-max-age': '600',
  };

  async function respond(request, requestId) {
    if (request.method === 'OPTIONS') return { statusCode: 204, headers: preflightHeaders };
    try {
      const body = await readBody(request);
      const event = createHttpEvent({ method: request.method, url: request.url, headers: request.headers, body, sub: userOf(users, request.headers.authorization), requestId });
      return await api(event);
    } catch (error) {
      const reply = errorReply(error, requestId);
      if (reply.statusCode >= 500) logger.error('The local server failed.', { requestId, ...errorFields(error) });
      return toHttpResponse({ ...reply, headers: { connection: 'close' } }, requestId);
    }
  }

  return createServer(async (request, response) => {
    const { statusCode, headers, body } = await respond(request, randomUUID());
    response.writeHead(statusCode, { ...corsHeaders, ...headers });
    response.end(body);
  });
}
