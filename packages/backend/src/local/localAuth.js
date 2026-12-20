import { randomBytes } from 'node:crypto';

const ENTRY = /^([^\s:,]{8,}):([^\s:,]+)$/;

/**
 * The users of the local server. Each one has a fixed token, which takes the place of a Cognito token. This
 * is for development only: in AWS, API Gateway verifies the tokens before the API is called.
 *
 * @param {string} [value]  `<token>:<user>,<token>:<user>`, the content of `LOCAL_AUTH_USERS`. Without it
 *   there is one user with a random token.
 * @returns {Map<string, string>} The user for each token.
 */
export function readLocalUsers(value) {
  if (!value) return new Map([[randomBytes(16).toString('hex'), 'local-planner']]);
  const users = new Map();
  for (const entry of value.split(',')) {
    const [, token, user] = ENTRY.exec(entry.trim()) ?? [];
    if (!token) throw new Error('LOCAL_AUTH_USERS must be a list like "<token>:<user>,<token>:<user>", with tokens of at least 8 characters.');
    if (users.has(token)) throw new Error('LOCAL_AUTH_USERS uses a token twice.');
    users.set(token, user);
  }
  return users;
}

/**
 * @param {Map<string, string>} users
 * @param {string|undefined} authorization  The `Authorization` header.
 * @returns {string|undefined} The user, or `undefined` if the token is missing or unknown.
 */
export const userOf = (users, authorization) => users.get(/^Bearer (\S+)$/.exec(authorization ?? '')?.[1]);
