import { FRIEND_PRIORITY, RELATION_TYPE } from '../enums.js';
import { InputValidationError } from '../errors.js';
import { buildRelationshipId } from '../ids.js';

/**
 * @typedef {Object} Relationship
 * @property {string} id
 * @property {string} eventId
 * @property {string} guestIdA
 * @property {string} guestIdB
 * @property {'CONFLICT'|'FRIEND'} type
 * @property {1|2|3|null} priority
 * @property {string} notes
 * @property {number} version       Optimistic lock, as on every other editable entity (`ADR-016`).
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * Return `[guestIdA, guestIdB]` sorted lexicographically by code unit.
 * @param {string} guestId1
 * @param {string} guestId2
 * @returns {[string, string]}
 */
export function normalizeGuestPair(guestId1, guestId2) {
  if (typeof guestId1 !== 'string' || typeof guestId2 !== 'string' || !guestId1 || !guestId2) {
    throw new InputValidationError('Relationship guest IDs must be non-empty strings.');
  }
  if (guestId1 === guestId2) {
    throw new InputValidationError('A relationship must connect two distinct guests.');
  }
  return guestId1 < guestId2 ? [guestId1, guestId2] : [guestId2, guestId1];
}

/**
 * Create a Relationship entity with normalized endpoint order and canonical ID.
 * @param {{
 *   id?: string,
 *   eventId: string,
 *   guestIdA: string,
 *   guestIdB: string,
 *   type: 'CONFLICT'|'FRIEND',
 *   priority?: 1|2|3|null,
 *   notes?: string,
 *   version?: number,
 *   createdAt?: string,
 *   updatedAt?: string
 * }} input
 * @returns {Relationship}
 */
export function createRelationship(input) {
  const [guestIdA, guestIdB] = normalizeGuestPair(input.guestIdA, input.guestIdB);
  const id = input.id ?? buildRelationshipId(guestIdA, guestIdB);
  const now = input.createdAt ?? new Date().toISOString();
  const type = input.type;
  const priority =
    type === RELATION_TYPE.CONFLICT
      ? null
      : (input.priority ?? FRIEND_PRIORITY.NORMAL);
  return {
    id,
    eventId: input.eventId,
    guestIdA,
    guestIdB,
    type,
    priority,
    notes: input.notes ?? '',
    version: input.version ?? 1,
    createdAt: now,
    updatedAt: input.updatedAt ?? now,
  };
}
