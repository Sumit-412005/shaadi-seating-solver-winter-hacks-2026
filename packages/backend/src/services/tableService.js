import { ConflictError } from '@shaadi/domain';
import { TABLE_KIND } from '../validation/entityKinds.js';
import { assertBelowLimit, entityChanges, newEntity, requireEntity } from './entities.js';

/**
 * Dining tables with capacity, wheelchair seats and zone (`FR-03`..`FR-05`).
 * @param {import('./index.js').ServiceContext} context
 */
export function createTableService({ repositories, access, now, newId }) {
  const { tables, plans } = repositories;

  return {
    /** @param {{ zone?: string }} filters */
    async list(caller, eventId, { zone }) {
      await access.requireEvent(caller, eventId);
      return (await tables.listAll(eventId)).filter((table) => !zone || table.zone === zone);
    },

    async get(caller, eventId, tableId) {
      await access.requireEvent(caller, eventId);
      return requireEntity(TABLE_KIND, tables, eventId, tableId);
    },

    async create(caller, eventId, input) {
      const event = await access.requireEvent(caller, eventId);
      const table = newEntity(TABLE_KIND, input, { eventId, now: now(), newId, defaults: { capacity: event.defaultTableCapacity } });
      await assertBelowLimit(TABLE_KIND, tables, eventId);
      return tables.create(table, { now: table.createdAt });
    },

    /** A table may shrink although the active plan seats more guests there. The plan is then stale, and its validation shows why. */
    async update(caller, eventId, tableId, input) {
      await access.requireEvent(caller, eventId);
      const table = await requireEntity(TABLE_KIND, tables, eventId, tableId);
      const changes = entityChanges(TABLE_KIND, table, input);
      return Object.keys(changes).length === 0 ? table : tables.update(table, changes, { now: now() });
    },

    /**
     * Delete a table. If the active plan seats guests there, this needs `force`, and the plan becomes invalid.
     * @param {{ force?: boolean }} options
     */
    async remove(caller, eventId, tableId, { force = false }) {
      const { activePlanId } = await access.requireEvent(caller, eventId);
      const table = await requireEntity(TABLE_KIND, tables, eventId, tableId);
      if (force) {
        await tables.remove(table, { now: now() });
        return;
      }
      // The plan's version is read before its seats, so a change in between makes the deletion fail instead of missing a guest.
      const plan = activePlanId ? await plans.get(eventId, activePlanId) : null;
      const seatedGuests = activePlanId ? (await plans.getAssignments(activePlanId)).filter((a) => a.tableId === tableId).length : 0;
      if (seatedGuests > 0) {
        throw new ConflictError('The active plan seats guests at this table. Repeat the request with force=true to delete it anyway, then re-optimize.', {
          code: 'TABLE_IN_ACTIVE_PLAN',
          details: { entityType: TABLE_KIND.type, entityId: tableId, activePlanId, seatedGuests },
        });
      }
      await tables.remove(table, { now: now(), unusedBy: { activePlanId, planVersion: plan?.version ?? null } });
    },
  };
}
