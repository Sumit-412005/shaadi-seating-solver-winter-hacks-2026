import { ID_PREFIX, RSVP_STATUS, VIP_TIER } from '../enums.js';
import { generateId } from '../ids.js';

/**
 * @typedef {Object} Guest
 * @property {string} id
 * @property {string} eventId
 * @property {string} firstName
 * @property {string} lastName
 * @property {string|null} familyId
 * @property {'CONFIRMED'|'PENDING'|'DECLINED'} rsvpStatus
 * @property {boolean} requiresWheelchair
 * @property {boolean} requiresWarmSeating
 * @property {'WARM'|'NEUTRAL'|'DRAFT_PRONE'|null} preferredZone
 * @property {'NONE'|'VIP'|'HEAD_TABLE'} vipTier
 * @property {string} dietaryNotes
 * @property {string|null} externalId
 * @property {number} version
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * Create a Guest entity with canonical defaults.
 * @param {Partial<Guest> & { eventId: string, firstName: string, lastName?: string }} input
 * @returns {Guest}
 */
export function createGuest(input) {
  const now = input.createdAt ?? new Date().toISOString();
  return {
    id: input.id ?? generateId(ID_PREFIX.GUEST),
    eventId: input.eventId,
    firstName: input.firstName,
    lastName: input.lastName ?? '',
    familyId: input.familyId ?? null,
    rsvpStatus: input.rsvpStatus ?? RSVP_STATUS.CONFIRMED,
    requiresWheelchair: Boolean(input.requiresWheelchair),
    requiresWarmSeating: Boolean(input.requiresWarmSeating),
    preferredZone: input.preferredZone ?? null,
    vipTier: input.vipTier ?? VIP_TIER.NONE,
    dietaryNotes: input.dietaryNotes ?? '',
    externalId: input.externalId ?? null,
    version: input.version ?? 1,
    createdAt: now,
    updatedAt: input.updatedAt ?? now,
  };
}
