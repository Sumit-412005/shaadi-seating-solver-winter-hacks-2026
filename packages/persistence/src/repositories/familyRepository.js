import { ENTITY_TYPE, InputValidationError } from '@shaadi/domain';
import { SK_PREFIX, familyKey, guestKey } from '../keys.js';
import { MAX_TRANSACTION_ACTIONS, bumpDataVersion, commit, readActiveEvent, retryOnEventChange } from '../transactions.js';
import { createEntityStore } from './entityStore.js';

/** Members that one transaction can unlink, next to the event, the family and one action in reserve. */
export const MAX_UNLINKED_MEMBERS = MAX_TRANSACTION_ACTIONS - 3;

/**
 * Families. A guest points to its family, never the other way round, so the two cannot disagree.
 * @param {import('../table/actions.js').TableGateway} table
 */
export function createFamilyRepository(table) {
  const families = createEntityStore(table, { type: ENTITY_TYPE.FAMILY, label: 'Family', skPrefix: SK_PREFIX.FAMILY, keyOf: familyKey });
  const guests = createEntityStore(table, { type: ENTITY_TYPE.GUEST, label: 'Guest', skPrefix: SK_PREFIX.GUEST, keyOf: guestKey });

  return {
    get: families.get,
    listAll: families.listAll,
    count: families.count,

    async create(family, { now }) {
      await commit(table, [bumpDataVersion(table, family.eventId, { now }), families.createAction(family)]);
      return family;
    },

    async update(family, changes, { now }) {
      await commit(table, [bumpDataVersion(table, family.eventId, { now }), families.updateAction(family, changes, now)]);
      return families.updated(family, changes, now);
    },

    /**
     * Change the family of several guests at once, all or nothing.
     * @param {import('@shaadi/domain').Family} family
     * @param {{ join: Array<import('@shaadi/domain').Guest>, leave: Array<import('@shaadi/domain').Guest> }} members  Guests as read.
     * @param {{ now: string }} options
     * @returns {Promise<Array<import('@shaadi/domain').Guest>>} The changed guests.
     */
    async changeMembers(family, { join, leave }, { now }) {
      const changes = [...join.map((guest) => [guest, { familyId: family.id }]), ...leave.map((guest) => [guest, { familyId: null }])];
      await commit(table, [
        bumpDataVersion(table, family.eventId, { now }),
        families.existsAction(family.eventId, family.id, () => families.notFound(family.id)),
        ...changes.map(([guest, change]) => guests.updateAction(guest, change, now)),
      ]);
      return changes.map(([guest, change]) => guests.updated(guest, change, now));
    },

    /**
     * Delete a family and unlink its members in the same transaction.
     * @returns {Promise<{ unlinkedGuestIds: Array<string> }>}
     */
    remove: (eventId, familyId, { now }) =>
      retryOnEventChange(async () => {
        const event = await readActiveEvent(table, eventId);
        const family = await families.get(eventId, familyId);
        if (!family) throw families.notFound(familyId);
        const members = (await guests.listAll(eventId)).filter((guest) => guest.familyId === familyId);
        if (members.length > MAX_UNLINKED_MEMBERS) {
          throw new InputValidationError(`A family with more than ${MAX_UNLINKED_MEMBERS} guests cannot be deleted at once. Move some guests to another family first.`, {
            code: 'TOO_MANY_LINKED_RECORDS',
            entityType: ENTITY_TYPE.FAMILY,
            entityId: familyId,
            linkedCount: members.length,
          });
        }
        await commit(table, [
          // The member list is only complete for the data version it was read at.
          bumpDataVersion(table, eventId, { now, expectedDataVersion: event.dataVersion }),
          families.deleteAction(family),
          ...members.map((guest) => guests.updateAction(guest, { familyId: null }, now)),
        ]);
        return { unlinkedGuestIds: members.map((guest) => guest.id) };
      }),
  };
}
