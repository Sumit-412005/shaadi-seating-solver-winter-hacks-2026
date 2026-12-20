import { ConflictError, ENTITY_TYPE } from '@shaadi/domain';
import { SK_PREFIX, planKey, tableKey } from '../keys.js';
import { equals } from '../table/actions.js';
import { EventChangedError, bumpDataVersion, commit } from '../transactions.js';
import { createEntityStore } from './entityStore.js';

/** @param {import('../table/actions.js').TableGateway} table */
export function createTableRepository(table) {
  const tables = createEntityStore(table, { type: ENTITY_TYPE.TABLE, label: 'Table', skPrefix: SK_PREFIX.TABLE, keyOf: tableKey });

  return {
    get: tables.get,
    listAll: tables.listAll,
    count: tables.count,

    async create(entity, { now }) {
      await commit(table, [bumpDataVersion(table, entity.eventId, { now }), tables.createAction(entity)]);
      return entity;
    },

    async update(entity, changes, { now }) {
      await commit(table, [bumpDataVersion(table, entity.eventId, { now }), tables.updateAction(entity, changes, now)]);
      return tables.updated(entity, changes, now);
    },

    /**
     * @param {import('@shaadi/domain').Table} entity
     * @param {{ now: string, unusedBy?: { activePlanId: string|null, planVersion: number|null } }} options
     *   `unusedBy` names the active plan in which the caller found the table empty. The deletion then only
     *   happens if that is still the active plan and nobody has changed it since.
     */
    async remove(entity, { now, unusedBy }) {
      try {
        await commit(table, [
          bumpDataVersion(table, entity.eventId, { now, expectedActivePlanId: unusedBy?.activePlanId }),
          tables.deleteAction(entity),
          ...(unusedBy?.activePlanId
            ? [
                {
                  kind: 'check',
                  key: planKey(entity.eventId, unusedBy.activePlanId),
                  condition: equals('version', unusedBy.planVersion),
                  onConditionFailed: () => new EventChangedError(),
                },
              ]
            : []),
        ]);
      } catch (error) {
        if (error instanceof EventChangedError) throw new ConflictError('The active plan changed while the table was being deleted. Reload and try again.', { details: { entityType: ENTITY_TYPE.TABLE, entityId: entity.id } });
        throw error;
      }
    },
  };
}
