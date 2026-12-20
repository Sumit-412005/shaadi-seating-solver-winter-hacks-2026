import { ConflictError, ENTITY_TYPE, EVENT_STATUS, InternalInvariantError } from '@shaadi/domain';
import { PartialWriteError, writeInBatches } from '../batchWriter.js';
import { GSI1, METADATA_SK, SK_PREFIX, eventItem, eventKey, eventPk, fromItem, ownerPk, planPk } from '../keys.js';
import { countAll, queryAll, queryPage } from '../queries.js';
import { allOf, equals, isOneOf, itemNotExists } from '../table/actions.js';
import { commit, explainEventCondition } from '../transactions.js';

/** Attempts to read a snapshot while other writers keep changing the event. */
const MAX_SNAPSHOT_ATTEMPTS = 4;

/** Rounds of a purge, in case something was still being written while it ran. */
const MAX_PURGE_ROUNDS = 5;

/**
 * Wedding events, the seating snapshot and event deletion (`ARCHITECTURE.md` §5.2, §5.3, §5.8).
 * @param {import('../table/actions.js').TableGateway} table
 * @param {object} [batchOptions]  See `writeInBatches`.
 */
export function createEventRepository(table, batchOptions) {
  const get = async (eventId) => fromItem(await table.get(eventKey(eventId)));
  const listEntities = async (eventId, skPrefix) => (await queryAll(table, { pk: eventPk(eventId), skPrefix })).map(fromItem);

  async function deleteKeys(keys) {
    const result = await writeInBatches(table, keys.map((key) => ({ delete: key })), batchOptions);
    if (result.failedKeys.length > 0) throw new PartialWriteError('Event deletion', result);
    return keys.length;
  }

  return {
    /** The event in any status, or `null`. */
    get,

    async create(event) {
      await commit(table, [
        {
          kind: 'put',
          item: eventItem(event),
          condition: itemNotExists(),
          onConditionFailed: () => new ConflictError('Event already exists.', { code: 'DUPLICATE', details: { entityType: ENTITY_TYPE.EVENT, entityId: event.id } }),
        },
      ]);
      return event;
    },

    /** One page of an owner's events, newest first. Eventually consistent: it reads the index. */
    async listByOwner(ownerId, { limit, cursor }) {
      const { items, nextCursor } = await queryPage(
        table,
        { index: GSI1, pk: ownerPk(ownerId), skPrefix: 'EVENT#', descending: true },
        {
          limit,
          cursor,
          sortKeyName: 'GSI1SK',
          startKeyOf: (GSI1SK) => ({ GSI1PK: ownerPk(ownerId), GSI1SK, ...eventKey(GSI1SK.slice(GSI1SK.lastIndexOf('#') + 1)) }),
        },
      );
      return { items: items.map(fromItem), nextCursor };
    },

    /**
     * Change event metadata. Metadata is not seating input, so `dataVersion` stays as it is (`ADR-010`).
     * @param {import('@shaadi/domain').WeddingEvent} event  As read; its `version` is the expected one.
     * @param {Partial<import('@shaadi/domain').WeddingEvent>} changes
     * @param {{ now: string }} options
     */
    async update(event, changes, { now }) {
      const item = await commit(table, [
        {
          kind: 'update',
          key: eventKey(event.id),
          set: { ...changes, updatedAt: now },
          add: { version: 1 },
          condition: allOf(equals('status', EVENT_STATUS.ACTIVE), equals('version', event.version)),
          onConditionFailed: () =>
            explainEventCondition(table, event.id, (current) =>
              new ConflictError('Event was changed in the meantime. Reload it and try again.', {
                details: { entityType: ENTITY_TYPE.EVENT, entityId: event.id, currentVersion: current.version },
              })),
        },
      ]);
      return fromItem(item);
    },

    /** Number of seating entities of the event. */
    async countEntities(eventId) {
      const [families, guests, relationships, tables] = await Promise.all(
        [SK_PREFIX.FAMILY, SK_PREFIX.GUEST, SK_PREFIX.RELATIONSHIP, SK_PREFIX.TABLE].map((skPrefix) => countAll(table, { pk: eventPk(eventId), skPrefix })),
      );
      return { families, guests, relationships, tables };
    },

    /**
     * Everything the validator and the optimizer need, as one consistent state (§5.3): the event is read
     * before and after the entities, and the read is repeated when `dataVersion` moved in between.
     * @param {string} eventId
     * @returns {Promise<{ event: object, families: Array<object>, guests: Array<object>, relationships: Array<object>, tables: Array<object> }|null>}
     *   `null` when the event does not exist.
     */
    async loadSnapshot(eventId) {
      let event = await get(eventId);
      for (let attempt = 1; event; attempt++) {
        const [families, guests, relationships, tables] = await Promise.all([
          listEntities(eventId, SK_PREFIX.FAMILY),
          listEntities(eventId, SK_PREFIX.GUEST),
          listEntities(eventId, SK_PREFIX.RELATIONSHIP),
          listEntities(eventId, SK_PREFIX.TABLE),
        ]);
        const after = await get(eventId);
        if (after?.dataVersion === event.dataVersion) return { event: after, families, guests, relationships, tables };
        if (attempt >= MAX_SNAPSHOT_ATTEMPTS) throw new ConflictError('The event data keeps changing. Try again in a moment.');
        event = after;
      }
      return null;
    },

    /** Start the deletion (§5.8): the event leaves its owner's list and every other operation refuses it. Repeatable. */
    async markDeleting(eventId, { now }) {
      const item = await commit(table, [
        {
          kind: 'update',
          key: eventKey(eventId),
          set: { status: EVENT_STATUS.DELETING, updatedAt: now },
          remove: ['GSI1PK', 'GSI1SK'],
          condition: isOneOf('status', [EVENT_STATUS.ACTIVE, EVENT_STATUS.DELETING]),
          onConditionFailed: () => explainEventCondition(table, eventId, () => new ConflictError('Event cannot be deleted in its current status.')),
        },
      ]);
      return fromItem(item);
    },

    /**
     * Delete all items of an event in status `DELETING`: plan partitions, event partition, and `METADATA`
     * last, so an interrupted purge can always be repeated.
     * @param {string} eventId
     * @returns {Promise<{ deletedItems: number }>}
     */
    async purge(eventId) {
      const event = await get(eventId);
      if (event && event.status !== EVENT_STATUS.DELETING) {
        throw new InternalInvariantError('Only an event that is marked for deletion can be purged.', { eventId });
      }
      let deletedItems = 0;
      for (let round = 1; ; round++) {
        const keys = (await queryAll(table, { pk: eventPk(eventId), keysOnly: true })).filter(({ SK }) => SK !== METADATA_SK);
        if (keys.length === 0) break;
        if (round > MAX_PURGE_ROUNDS) throw new ConflictError('The event is still being written to; repeat the deletion.');
        // The plan items lead to the assignment partitions, so the assignments go first.
        for (const { SK } of keys.filter((key) => key.SK.startsWith(SK_PREFIX.PLAN))) {
          deletedItems += await deleteKeys(await queryAll(table, { pk: planPk(SK.slice(SK_PREFIX.PLAN.length)), keysOnly: true }));
        }
        deletedItems += await deleteKeys(keys);
      }
      if (event) deletedItems += await deleteKeys([eventKey(eventId)]);
      return { deletedItems };
    },
  };
}
