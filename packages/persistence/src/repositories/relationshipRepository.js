import { ENTITY_TYPE, InputValidationError, parseRelationshipId } from '@shaadi/domain';
import { SK_PREFIX, guestKey, relationshipKey } from '../keys.js';
import { bumpDataVersion, commit } from '../transactions.js';
import { createEntityStore } from './entityStore.js';

/**
 * Relationships. The key is the ordered guest pair, so a second relationship for the same pair cannot be
 * stored, whatever its type and whatever the order the guests were given in (`IV-02`).
 * @param {import('../table/actions.js').TableGateway} table
 */
export function createRelationshipRepository(table) {
  const relationships = createEntityStore(table, { type: ENTITY_TYPE.RELATIONSHIP, label: 'Relationship', skPrefix: SK_PREFIX.RELATIONSHIP, keyOf: relationshipKey });
  const guests = createEntityStore(table, { type: ENTITY_TYPE.GUEST, label: 'Guest', skPrefix: SK_PREFIX.GUEST, keyOf: guestKey });

  const guestCheck = (relationship, field) =>
    guests.existsAction(relationship.eventId, relationship[field], () =>
      new InputValidationError('A guest of the relationship does not exist.', {
        ruleId: 'IV-02',
        code: 'UNKNOWN_GUEST_REFERENCE',
        message: `Relationship references unknown guest "${relationship[field]}".`,
        entityType: ENTITY_TYPE.RELATIONSHIP,
        field,
      }));

  return {
    /** `null` also for an ID that cannot belong to any relationship. */
    get: async (eventId, relationshipId) => (parseRelationshipId(relationshipId) ? relationships.get(eventId, relationshipId) : null),
    listAll: relationships.listAll,
    count: relationships.count,

    async create(relationship, { now }) {
      await commit(table, [
        bumpDataVersion(table, relationship.eventId, { now }),
        relationships.createAction(relationship),
        guestCheck(relationship, 'guestIdA'),
        guestCheck(relationship, 'guestIdB'),
      ]);
      return relationship;
    },

    async update(relationship, changes, { now }) {
      await commit(table, [bumpDataVersion(table, relationship.eventId, { now }), relationships.updateAction(relationship, changes, now)]);
      return relationships.updated(relationship, changes, now);
    },

    async remove(relationship, { now }) {
      await commit(table, [bumpDataVersion(table, relationship.eventId, { now }), relationships.deleteAction(relationship)]);
    },
  };
}
