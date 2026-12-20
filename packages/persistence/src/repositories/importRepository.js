import { ENTITY_TYPE, IMPORT_STATUS } from '@shaadi/domain';
import { writeInBatches } from '../batchWriter.js';
import { SK_PREFIX, familyKey, guestKey, importKey, relationshipKey, tableKey, toItem } from '../keys.js';
import { isOneOf } from '../table/actions.js';
import { appendHistory, bumpDataVersion, commit } from '../transactions.js';
import { createEntityStore } from './entityStore.js';

const KEY_OF = Object.freeze({
  [ENTITY_TYPE.FAMILY]: familyKey,
  [ENTITY_TYPE.GUEST]: guestKey,
  [ENTITY_TYPE.RELATIONSHIP]: relationshipKey,
  [ENTITY_TYPE.TABLE]: tableKey,
});

/** An import that can still be worked on. */
const UNFINISHED = [IMPORT_STATUS.IN_PROGRESS, IMPORT_STATUS.PARTIAL_FAILURE];

/**
 * Bulk imports (`ARCHITECTURE.md` §5.7). An import is **not atomic**: its rows are written in batches.
 * `dataVersion` is increased before an attempt writes its first row and again when it finishes. A plan that
 * was computed before the attempt is therefore stale even if the attempt is cut short, and one that was
 * computed while the rows were being written becomes stale when the attempt finishes.
 * @param {import('../table/actions.js').TableGateway} table
 * @param {object} [batchOptions]  See `writeInBatches`.
 */
export function createImportRepository(table, batchOptions) {
  const imports = createEntityStore(table, { type: ENTITY_TYPE.IMPORT, label: 'Import', skPrefix: SK_PREFIX.IMPORT, keyOf: importKey });

  return {
    get: imports.get,

    /**
     * Register an import before its first row is written.
     * @param {import('@shaadi/domain').ImportJob} importJob
     * @returns {Promise<{ importJob: import('@shaadi/domain').ImportJob, isNew: boolean }>}
     *   The stored import if one with this ID already exists.
     */
    async begin(importJob, { now }) {
      const existing = await imports.get(importJob.eventId, importJob.id);
      if (existing) return { importJob: existing, isNew: false };
      await commit(table, [bumpDataVersion(table, importJob.eventId, { now }), imports.createAction(importJob)]);
      return { importJob, isNew: true };
    },

    /**
     * Register another attempt at an unfinished import, before it writes its first row.
     * @param {import('@shaadi/domain').ImportJob} importJob  As stored.
     * @returns {Promise<import('@shaadi/domain').ImportJob>}
     */
    async resume(importJob, { now }) {
      await commit(table, [
        bumpDataVersion(table, importJob.eventId, { now }),
        {
          kind: 'update',
          key: importKey(importJob.eventId, importJob.id),
          set: { status: IMPORT_STATUS.IN_PROGRESS, updatedAt: now },
          condition: isOneOf('status', UNFINISHED),
          onConditionFailed: imports.explainChange(importJob.eventId, importJob.id),
        },
      ]);
      return { ...importJob, status: IMPORT_STATUS.IN_PROGRESS, updatedAt: now };
    },

    /**
     * Write new entities of one type in batches. The caller has left out the ones that already exist:
     * batches have no conditions, so an existing entity would be overwritten.
     * @param {string} entityType
     * @param {Array<{ id: string, eventId: string }>} entities
     * @returns {Promise<{ failedIds: Set<string> }>} Entities that were not written.
     */
    async writeEntities(entityType, entities) {
      const keyOf = KEY_OF[entityType];
      const idBySortKey = new Map(entities.map((entity) => [keyOf(entity.eventId, entity.id).SK, entity.id]));
      const requests = entities.map((entity) => ({ put: toItem(entityType, keyOf(entity.eventId, entity.id), entity) }));
      const { failedKeys } = await writeInBatches(table, requests, batchOptions);
      return { failedIds: new Set(failedKeys.map((key) => idBySortKey.get(key.SK))) };
    },

    /**
     * Store the result of an attempt. `COMPLETED` is final; a partial failure can be resumed.
     * @param {import('@shaadi/domain').ImportJob} importJob
     * @param {{ history: import('@shaadi/domain').HistoryEntry, now: string }} options
     */
    async finish(importJob, { history, now }) {
      const finished = { ...importJob, updatedAt: now };
      await commit(table, [
        bumpDataVersion(table, importJob.eventId, { now }),
        {
          kind: 'put',
          item: toItem(ENTITY_TYPE.IMPORT, importKey(importJob.eventId, importJob.id), finished),
          condition: isOneOf('status', UNFINISHED),
          onConditionFailed: imports.explainChange(importJob.eventId, importJob.id),
        },
        appendHistory(history),
      ]);
      return finished;
    },
  };
}
