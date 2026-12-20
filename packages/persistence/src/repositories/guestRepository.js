import { ConflictError, ENTITY_TYPE, InputValidationError } from '@shaadi/domain';
import { SK_PREFIX, familyKey, guestKey, relationshipKey } from '../keys.js';
import { MAX_TRANSACTION_ACTIONS, appendHistory, bumpDataVersion, commit, readActiveEvent, retryOnEventChange } from '../transactions.js';
import { equals } from '../table/actions.js';
import { createEntityStore } from './entityStore.js';

/** Relationships that are deleted together with a guest (`ARCHITECTURE.md` §6.2). */
export const MAX_CASCADED_RELATIONSHIPS = MAX_TRANSACTION_ACTIONS - 3;

/** @param {import('../table/actions.js').TableGateway} table */
export function createGuestRepository(table) {
  const guests = createEntityStore(table, { type: ENTITY_TYPE.GUEST, label: 'Guest', skPrefix: SK_PREFIX.GUEST, keyOf: guestKey });
  const families = createEntityStore(table, { type: ENTITY_TYPE.FAMILY, label: 'Family', skPrefix: SK_PREFIX.FAMILY, keyOf: familyKey });
  const relationships = createEntityStore(table, { type: ENTITY_TYPE.RELATIONSHIP, label: 'Relationship', skPrefix: SK_PREFIX.RELATIONSHIP, keyOf: relationshipKey });

  /** `IV-04`: the family must exist at the moment the guest is written, not only when it was validated. */
  const familyCheck = (eventId, familyId) =>
    familyId
      ? [
          families.existsAction(eventId, familyId, () =>
            new InputValidationError('The family of the guest does not exist.', {
              ruleId: 'IV-04',
              code: 'UNKNOWN_FAMILY_REFERENCE',
              message: `Guest references unknown familyId "${familyId}".`,
              entityType: ENTITY_TYPE.GUEST,
              field: 'familyId',
            })),
        ]
      : [];

  return {
    get: guests.get,
    listAll: guests.listAll,
    count: guests.count,

    async create(guest, { now }) {
      await commit(table, [bumpDataVersion(table, guest.eventId, { now }), guests.createAction(guest), ...familyCheck(guest.eventId, guest.familyId)]);
      return guest;
    },

    /**
     * @param {import('@shaadi/domain').Guest} guest  As read; its `version` is the expected one.
     * @param {Partial<import('@shaadi/domain').Guest>} changes
     * @param {{ now: string, history?: import('@shaadi/domain').HistoryEntry|null }} options
     */
    async update(guest, changes, { now, history = null }) {
      await commit(table, [
        bumpDataVersion(table, guest.eventId, { now }),
        guests.updateAction(guest, changes, now),
        ...familyCheck(guest.eventId, changes.familyId),
        ...(history ? [appendHistory(history)] : []),
      ]);
      return guests.updated(guest, changes, now);
    },

    /**
     * The atomic RSVP batch (`FR-16`): either every guest gets the new status or none does. Guests whose
     * status stays the same are only checked, so their `version` does not change.
     *
     * @param {string} eventId
     * @param {Array<{ guest: import('@shaadi/domain').Guest, rsvpStatus: string }>} updates  Guests as read; `guest.version` is the expected one.
     * @param {{ now: string, history: import('@shaadi/domain').HistoryEntry }} options
     * @returns {Promise<Array<import('@shaadi/domain').Guest>>} All guests of the batch, in the given order.
     */
    async updateRsvpBatch(eventId, updates, { now, history }) {
      const isChange = ({ guest, rsvpStatus }) => guest.rsvpStatus !== rsvpStatus;
      const actions = updates.map((update) =>
        isChange(update)
          ? guests.updateAction(update.guest, { rsvpStatus: update.rsvpStatus }, now)
          : {
              kind: 'check',
              key: guestKey(eventId, update.guest.id),
              condition: equals('version', update.guest.version),
              onConditionFailed: guests.explainChange(eventId, update.guest.id),
            });
      const bump = bumpDataVersion(table, eventId, { now });
      await commit(table, [bump, ...actions, appendHistory(history)], {
        /** Report every guest that is in the way, not only the first one. */
        async explain(failed) {
          if (failed.includes(bump)) return undefined;
          const errors = await Promise.all(failed.map((action) => action.onConditionFailed()));
          return new ConflictError('Some guests were changed in the meantime, so no RSVP was updated. Reload and try again.', { details: errors.map((error) => error.details) });
        },
      });
      return updates.map((update) => (isChange(update) ? guests.updated(update.guest, { rsvpStatus: update.rsvpStatus }, now) : update.guest));
    },

    /**
     * Delete a guest and all its relationships in one transaction.
     * @returns {Promise<{ deletedRelationshipIds: Array<string> }>}
     */
    remove: (eventId, guestId, { now }) =>
      retryOnEventChange(async () => {
        const event = await readActiveEvent(table, eventId);
        const guest = await guests.get(eventId, guestId);
        if (!guest) throw guests.notFound(guestId);
        const linked = (await relationships.listAll(eventId)).filter((r) => r.guestIdA === guestId || r.guestIdB === guestId);
        if (linked.length > MAX_CASCADED_RELATIONSHIPS) {
          throw new InputValidationError(`A guest with more than ${MAX_CASCADED_RELATIONSHIPS} relationships cannot be deleted at once. Remove some relationships first.`, {
            code: 'TOO_MANY_LINKED_RECORDS',
            entityType: ENTITY_TYPE.GUEST,
            entityId: guestId,
            linkedCount: linked.length,
          });
        }
        await commit(table, [
          // The relationship list is only complete for the data version it was read at.
          bumpDataVersion(table, eventId, { now, expectedDataVersion: event.dataVersion }),
          guests.deleteAction(guest),
          ...linked.map((relationship) => relationships.deleteAction(relationship)),
        ]);
        return { deletedRelationshipIds: linked.map((relationship) => relationship.id) };
      }),
  };
}
