import { ID_PREFIX } from '../enums.js';
import { generateId } from '../ids.js';

/**
 * @typedef {Object} HistoryEntry
 * @property {string} id
 * @property {string} eventId
 * @property {string|null} planId
 * @property {string} actorId
 * @property {string} action
 * @property {string} summary
 * @property {object} details
 * @property {string} createdAt
 */

/**
 * Create an immutable HistoryEntry entity (`P1`).
 * @param {Partial<HistoryEntry> & { eventId: string, actorId: string, action: string, summary: string }} input
 * @returns {HistoryEntry}
 */
export function createHistoryEntry(input) {
  return {
    id: input.id ?? generateId(ID_PREFIX.HISTORY),
    eventId: input.eventId,
    planId: input.planId ?? null,
    actorId: input.actorId,
    action: input.action,
    summary: input.summary,
    details: input.details ? { ...input.details } : {},
    createdAt: input.createdAt ?? new Date().toISOString(),
  };
}
