import { FAMILY_SIDE, ID_PREFIX } from '../enums.js';
import { generateId } from '../ids.js';

/**
 * @typedef {Object} Family
 * @property {string} id
 * @property {string} eventId
 * @property {string} name
 * @property {'BRIDE'|'GROOM'|'MUTUAL'|'OTHER'} side
 * @property {string} colorTag
 * @property {string|null} externalId
 * @property {number} version
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * Create a Family entity with canonical defaults.
 * @param {Partial<Family> & { eventId: string, name: string }} input
 * @returns {Family}
 */
export function createFamily(input) {
  const now = input.createdAt ?? new Date().toISOString();
  return {
    id: input.id ?? generateId(ID_PREFIX.FAMILY),
    eventId: input.eventId,
    name: input.name,
    side: input.side ?? FAMILY_SIDE.MUTUAL,
    colorTag: input.colorTag ?? '#6366F1',
    externalId: input.externalId ?? null,
    version: input.version ?? 1,
    createdAt: now,
    updatedAt: input.updatedAt ?? now,
  };
}
