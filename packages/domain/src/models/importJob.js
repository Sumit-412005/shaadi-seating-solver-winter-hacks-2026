import { ID_PREFIX, IMPORT_STATUS } from '../enums.js';
import { generateId } from '../ids.js';

/**
 * @typedef {Object} ImportJob
 * @property {string} id
 * @property {string} eventId
 * @property {'IN_PROGRESS'|'COMPLETED'|'PARTIAL_FAILURE'} status
 * @property {Record<string, { requested: number, created: number, skippedExisting: number, failed: number }>} counts
 * @property {Array<{ entityType: string, externalId: string, reason: string }>} failures
 * @property {string|null} documentHash  SHA-256 of the imported document. The same import ID with another
 *   document is a client error, not a retry (`ADR-016`).
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * Create an ImportJob entity with canonical defaults.
 * @param {Partial<ImportJob> & { eventId: string }} input
 * @returns {ImportJob}
 */
export function createImportJob(input) {
  const now = input.createdAt ?? new Date().toISOString();
  return {
    id: input.id ?? generateId(ID_PREFIX.IMPORT),
    eventId: input.eventId,
    status: input.status ?? IMPORT_STATUS.IN_PROGRESS,
    counts: input.counts ?? {
      families: { requested: 0, created: 0, skippedExisting: 0, failed: 0 },
      tables: { requested: 0, created: 0, skippedExisting: 0, failed: 0 },
      guests: { requested: 0, created: 0, skippedExisting: 0, failed: 0 },
      relationships: { requested: 0, created: 0, skippedExisting: 0, failed: 0 },
    },
    failures: Array.isArray(input.failures) ? [...input.failures] : [],
    documentHash: input.documentHash ?? null,
    createdAt: now,
    updatedAt: input.updatedAt ?? now,
  };
}
