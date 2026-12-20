import { unauthenticated } from '../errors.js';

/**
 * @typedef {{ sub: string }} Caller  The signed-in user. `sub` is the Cognito subject and the `ownerId` of events.
 */

/**
 * Identify the caller from the claims that API Gateway's JWT authorizer has verified (`ARCHITECTURE.md`
 * §12). Nothing else in the request counts as an identity. Without verified claims there is no caller, so a
 * deployment that forgets the authorizer answers `401` to everyone instead of being open.
 *
 * @param {object} event  API Gateway HTTP API event, payload format 2.0.
 * @returns {Caller}
 */
export function callerFromJwtClaims(event) {
  const sub = event.requestContext?.authorizer?.jwt?.claims?.sub;
  if (typeof sub !== 'string' || sub === '') throw unauthenticated();
  return { sub };
}
