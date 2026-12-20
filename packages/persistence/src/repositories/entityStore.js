import { ConflictError, NotFoundError } from '@shaadi/domain';
import { eventPk, fromItem, toItem } from '../keys.js';
import { countAll, queryAll, queryPage } from '../queries.js';
import { equals, itemExists, itemNotExists } from '../table/actions.js';

/**
 * What all repositories of one entity type inside an event partition share: reads, and the write actions
 * that they combine into transactions.
 *
 * Every change of a stored entity increments its `version`. An entity that was read at version `v` is
 * therefore still exactly the stored one while the condition `version = v` holds, and the new state can be
 * computed instead of read again.
 *
 * @param {import('../table/actions.js').TableGateway} table
 * @param {{ type: string, label: string, skPrefix: string, keyOf: (eventId: string, id: string) => import('../keys.js').TableKey }} config
 */
export function createEntityStore(table, { type, label, skPrefix, keyOf }) {
  const range = (eventId) => ({ pk: eventPk(eventId), skPrefix });

  /** @returns {NotFoundError} */
  const notFound = (id) => new NotFoundError(`${label} not found.`, { entityType: type, entityId: id });

  const get = async (eventId, id) => fromItem(await table.get(keyOf(eventId, id)));

  /** Why a condition on an entity failed: it is gone (404), or it has another version by now (409). */
  const explainChange = (eventId, id) => async () => {
    const current = await get(eventId, id);
    if (!current) return notFound(id);
    return new ConflictError(`${label} was changed in the meantime. Reload it and try again.`, {
      details: { entityType: type, entityId: id, currentVersion: current.version },
    });
  };

  return {
    get,
    notFound,
    explainChange,

    /** All entities of the event, ordered by ID. */
    listAll: async (eventId) => (await queryAll(table, range(eventId))).map(fromItem),

    /** One page, newest first: these IDs start with their creation time. */
    async listNewestFirst(eventId, { limit, cursor }) {
      const query = { ...range(eventId), descending: true };
      const { items, nextCursor } = await queryPage(table, query, { limit, cursor, startKeyOf: (SK) => ({ PK: eventPk(eventId), SK }) });
      return { items: items.map(fromItem), nextCursor };
    },

    count: (eventId) => countAll(table, range(eventId)),

    /** @returns {import('../table/actions.js').WriteAction} */
    createAction: (entity) => ({
      kind: 'put',
      item: toItem(type, keyOf(entity.eventId, entity.id), entity),
      condition: itemNotExists(),
      onConditionFailed: () => new ConflictError(`${label} already exists.`, { code: 'DUPLICATE', details: { entityType: type, entityId: entity.id } }),
    }),

    /** @returns {import('../table/actions.js').WriteAction} */
    updateAction: (entity, changes, now) => ({
      kind: 'update',
      key: keyOf(entity.eventId, entity.id),
      set: { ...changes, updatedAt: now },
      add: { version: 1 },
      condition: equals('version', entity.version),
      onConditionFailed: explainChange(entity.eventId, entity.id),
    }),

    /** The entity as `updateAction` leaves it. */
    updated: (entity, changes, now) => ({ ...entity, ...changes, version: entity.version + 1, updatedAt: now }),

    /** @returns {import('../table/actions.js').WriteAction} */
    deleteAction: (entity) => ({
      kind: 'delete',
      key: keyOf(entity.eventId, entity.id),
      condition: equals('version', entity.version),
      onConditionFailed: explainChange(entity.eventId, entity.id),
    }),

    /** Require that an entity this write refers to still exists. @returns {import('../table/actions.js').WriteAction} */
    existsAction: (eventId, id, onMissing) => ({
      kind: 'check',
      key: keyOf(eventId, id),
      condition: itemExists(),
      onConditionFailed: onMissing,
    }),
  };
}
