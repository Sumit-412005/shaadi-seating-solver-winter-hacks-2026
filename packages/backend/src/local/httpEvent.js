import { randomUUID } from 'node:crypto';

/**
 * A request in the form in which API Gateway HTTP APIs send it to a Lambda function (payload format 2.0).
 * @param {{
 *   method: string, url: string, headers?: Record<string, string>, body?: Buffer,
 *   sub?: string, requestId?: string
 * }} request  `url` is path and query string. `sub` is the user that the JWT authorizer would have verified.
 */
export function createHttpEvent({ method, url, headers = {}, body, sub, requestId = randomUUID() }) {
  const [rawPath, rawQueryString = ''] = url.split(/\?(.*)/s);
  return {
    version: '2.0',
    routeKey: '$default',
    rawPath,
    rawQueryString,
    headers,
    requestContext: {
      requestId,
      stage: '$default',
      http: { method, path: rawPath },
      ...(sub === undefined ? {} : { authorizer: { jwt: { claims: { sub }, scopes: null } } }),
    },
    ...(body === undefined || body.length === 0 ? {} : { body: body.toString('base64') }),
    isBase64Encoded: body !== undefined && body.length > 0,
  };
}

/**
 * A client that calls the API in the same process, without a network.
 * @param {(event: object) => Promise<{ statusCode: number, headers: object, body?: string }>} api
 * @param {{ sub?: string }} [options]  The signed-in user; nobody if it is missing.
 * @returns {(method: string, url: string, body?: object) => Promise<{ status: number, headers: object, body: object|null }>}
 */
export const createLocalClient =
  (api, { sub } = {}) =>
  async (method, url, body) => {
    const response = await api(createHttpEvent({ method, url: `/api/v1${url}`, sub, body: body === undefined ? undefined : Buffer.from(JSON.stringify(body)) }));
    return { status: response.statusCode, headers: response.headers, body: response.body === undefined ? null : JSON.parse(response.body) };
  };
