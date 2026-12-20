import { DomainError } from '@shaadi/domain';
import { ApiError } from '../errors.js';

/** @typedef {{ statusCode: number, body: object|null, headers?: Record<string, string> }} Reply */

/** @param {object} body @returns {Reply} */
export const ok = (body) => ({ statusCode: 200, body });
/** @param {object} body @returns {Reply} */
export const created = (body) => ({ statusCode: 201, body });
/** @param {object} body @returns {Reply} */
export const accepted = (body) => ({ statusCode: 202, body });
/** @returns {Reply} */
export const noContent = () => ({ statusCode: 204, body: null });
/** Some rows of an import failed. @param {object} body @returns {Reply} */
export const multiStatus = (body) => ({ statusCode: 207, body });

/**
 * Turn a reply into the response format of API Gateway HTTP APIs (payload format 2.0).
 * @param {Reply} reply
 * @param {string} requestId
 */
export function toHttpResponse({ statusCode, body, headers = {} }, requestId) {
  return {
    statusCode,
    headers: {
      ...(body === null ? {} : { 'content-type': 'application/json; charset=utf-8' }),
      'cache-control': 'no-store',
      'x-request-id': requestId,
      ...headers,
    },
    ...(body === null ? {} : { body: JSON.stringify(body) }),
  };
}

const asList = (details) => (details === null || details === undefined ? [] : [details].flat());

/**
 * Map an error to the error envelope (`ARCHITECTURE.md` §6.1). What went wrong inside the server stays
 * inside: the client gets a neutral message and the request ID, and the log has the rest.
 * @param {unknown} error
 * @param {string} requestId
 * @returns {Reply}
 */
export function errorReply(error, requestId) {
  const isForClient = error instanceof ApiError || (error instanceof DomainError && error.statusCode < 500);
  const { statusCode, code, message, details, headers } = isForClient
    ? error
    : { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Something went wrong on the server. Try again later.', details: null };
  return { statusCode, headers, body: { error: { code, message, details: asList(details), requestId } } };
}
