import { DomainError } from '@shaadi/domain';

/**
 * An error whose code and message are meant for the client, whatever its status. All other errors with a
 * status of 500 or above reach the client only as `INTERNAL_ERROR` (see `httpResponse.js`).
 */
export class ApiError extends DomainError {
  /**
   * @param {string} message
   * @param {{ code: string, statusCode: number, details?: unknown, headers?: Record<string, string> }} options
   */
  constructor(message, { headers, ...options }) {
    super(message, options);
    this.headers = headers;
  }
}

/** @param {string} message */
export const malformedRequest = (message) => new ApiError(message, { code: 'MALFORMED_REQUEST', statusCode: 400 });

export const unauthenticated = () => new ApiError('Sign in to use this API.', { code: 'UNAUTHENTICATED', statusCode: 401 });

export const routeNotFound = () => new ApiError('There is no such API route.', { code: 'ROUTE_NOT_FOUND', statusCode: 404 });

/** @param {Array<string>} allowed  Methods that the route has. */
export const methodNotAllowed = (allowed) =>
  new ApiError('This route does not support the request method.', { code: 'METHOD_NOT_ALLOWED', statusCode: 405, headers: { allow: allowed.join(', ') } });

/** @param {number} maxBytes */
export const payloadTooLarge = (maxBytes) =>
  new ApiError(`The request body is larger than ${Math.floor(maxBytes / 1024)} KB.`, { code: 'PAYLOAD_TOO_LARGE', statusCode: 413 });

/**
 * A plan, or the plan that a change would lead to, breaks hard constraints.
 * @param {(count: string) => string} describe  Gets "1 hard constraint", "2 hard constraints" and so on.
 * @param {Array<object>} violations
 */
export const hardConstraintViolation = (describe, violations) =>
  new ApiError(describe(`${violations.length} hard constraint${violations.length === 1 ? '' : 's'}`), { code: 'HARD_CONSTRAINT_VIOLATION', statusCode: 422, details: violations });
