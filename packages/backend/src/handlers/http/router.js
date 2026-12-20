import { MAX_BODY_BYTES } from '../../config.js';
import { malformedRequest, methodNotAllowed, payloadTooLarge, routeNotFound } from '../../errors.js';
import { callerFromJwtClaims } from '../../utils/auth.js';
import { errorReply, toHttpResponse } from '../../utils/httpResponse.js';
import { errorFields } from '../../utils/logger.js';
import { isObject } from '../../validation/fields.js';
import { parseQuery } from './query.js';

/** @typedef {import('../../utils/httpResponse.js').Reply} Reply */

/**
 * @typedef {Object} RouteRequest
 * @property {import('../../utils/auth.js').Caller} caller  Missing on public routes.
 * @property {Record<string, string>} params
 * @property {Record<string, unknown>} query
 * @property {object} body  `{}` when the request has none.
 *
 * @typedef {Object} Route
 * @property {'GET'|'POST'|'PATCH'|'DELETE'} method
 * @property {string} path  Below the base path, with parameters in braces: `/events/{eventId}`.
 * @property {boolean} [public]  Can be used without signing in.
 * @property {Record<string, import('./query.js').QueryParameter>} [query]  The allowed query parameters.
 * @property {number} [maxBodyBytes]
 * @property {(request: RouteRequest) => Reply|Promise<Reply>} handle
 */

/** All routes are below this path. The API stage must be `$default`, which adds nothing to the path. */
export const BASE_PATH = '/api/v1';

const PARAMETER = /^\{(\w+)\}$/;
const METHODS_WITH_BODY = new Set(['POST', 'PATCH']);

const segmentsOf = (path) => path.split('/').slice(1);

function decode(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw malformedRequest('The path of the request is not encoded correctly.');
  }
}

/** Values of the path parameters, or `null` if the path does not belong to the route. */
function matchPath(pattern, segments) {
  if (pattern.length !== segments.length) return null;
  const params = {};
  for (let i = 0; i < pattern.length; i++) {
    const name = PARAMETER.exec(pattern[i])?.[1];
    if (name ? segments[i] === '' : segments[i] !== pattern[i]) return null;
    if (name) params[name] = segments[i];
  }
  return Object.fromEntries(Object.entries(params).map(([name, segment]) => [name, decode(segment)]));
}

/** The JSON object in the body. What the parser complains about is not repeated: it can quote guest data. */
function parseBody({ body, isBase64Encoded }, maxBytes) {
  if (body === undefined || body === null || body === '') return {};
  const bytes = Buffer.from(body, isBase64Encoded ? 'base64' : 'utf8');
  if (bytes.length > maxBytes) throw payloadTooLarge(maxBytes);
  let value;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw malformedRequest('The request body is not valid JSON.');
  }
  if (!isObject(value)) throw malformedRequest('The request body must be a JSON object.');
  return value;
}

/**
 * The entry point of the HTTP API: one function that takes API Gateway HTTP API events (payload format
 * 2.0) and returns their responses. It finds the route, identifies the caller, reads the request, and maps
 * every error to the error envelope. A route is public only if it says so; all others need a caller.
 *
 * @param {{
 *   routes: Array<Route>,
 *   logger: ReturnType<typeof import('../../utils/logger.js').createLogger>,
 *   authenticate?: (event: object) => import('../../utils/auth.js').Caller|Promise<import('../../utils/auth.js').Caller>,
 *   clock?: () => number
 * }} options  `authenticate` throws if there is no caller.
 */
export function createRouter({ routes, logger, authenticate = callerFromJwtClaims, clock = Date.now }) {
  // Fixed words win over parameters: `/plans/active` is not the plan with the ID "active".
  const table = routes
    .map((route) => ({ route, pattern: segmentsOf(BASE_PATH + route.path) }))
    .sort((a, b) => a.pattern.filter((s) => PARAMETER.test(s)).length - b.pattern.filter((s) => PARAMETER.test(s)).length);

  function findRoute(method, rawPath) {
    const segments = segmentsOf(rawPath);
    const matches = table.map(({ route, pattern }) => ({ route, params: matchPath(pattern, segments) })).filter(({ params }) => params !== null);
    const match = matches.find(({ route }) => route.method === method);
    if (match) return match;
    if (matches.length === 0) throw routeNotFound();
    throw methodNotAllowed([...new Set(matches.map(({ route }) => route.method))].sort());
  }

  return async function handleRequest(event) {
    const startedAt = clock();
    const { requestId, http } = event.requestContext;
    const context = { requestId, method: http.method };
    let reply;
    try {
      const { route, params } = findRoute(http.method, event.rawPath);
      Object.assign(context, { route: route.path, eventId: params.eventId });
      const caller = route.public ? undefined : await authenticate(event);
      const query = parseQuery(event.rawQueryString ?? '', route.query ?? {});
      const body = METHODS_WITH_BODY.has(route.method) ? parseBody(event, route.maxBodyBytes ?? MAX_BODY_BYTES) : {};
      reply = await route.handle({ caller, params, query, body });
    } catch (error) {
      reply = errorReply(error, requestId);
      context.code = reply.body.error.code;
      if (reply.statusCode >= 500) logger.error('The request failed.', { ...context, ...errorFields(error) });
    }
    logger.info('Request handled.', { ...context, statusCode: reply.statusCode, durationMs: clock() - startedAt });
    return toHttpResponse(reply, requestId);
  };
}
