import { FRIEND_PRIORITY, RELATION_TYPE } from '@shaadi/domain';
import { RELATIONSHIP_KIND } from '../validation/entityKinds.js';
import { assertNoIssues, pick, unknownFieldIssues } from '../validation/fields.js';
import { assertBelowLimit, entityChanges, requireEntity } from './entities.js';

const CREATE_FIELDS = ['guestIdA', 'guestIdB', ...RELATIONSHIP_KIND.fields];

/**
 * Conflicts and friendships between two guests (`FR-06`, `FR-07`). The pair is the identity of a
 * relationship and cannot be changed: delete the relationship and create another one.
 * @param {import('./index.js').ServiceContext} context
 */
export function createRelationshipService({ repositories, access, now }) {
  const { relationships } = repositories;

  return {
    /** @param {{ type?: string, guestId?: string }} filters */
    async list(caller, eventId, { type, guestId }) {
      await access.requireEvent(caller, eventId);
      return (await relationships.listAll(eventId)).filter((r) => (!type || r.type === type) && (!guestId || r.guestIdA === guestId || r.guestIdB === guestId));
    },

    async get(caller, eventId, relationshipId) {
      await access.requireEvent(caller, eventId);
      return requireEntity(RELATIONSHIP_KIND, relationships, eventId, relationshipId);
    },

    /** The order of the two guests does not matter; a second relationship for the pair is a `409 DUPLICATE`. */
    async create(caller, eventId, input) {
      await access.requireEvent(caller, eventId);
      const defaultPriority = input.type === RELATION_TYPE.FRIEND ? FRIEND_PRIORITY.NORMAL : null;
      const values = { priority: defaultPriority, ...pick(input, CREATE_FIELDS), eventId };
      assertNoIssues('The relationship is not valid.', [...unknownFieldIssues(input, CREATE_FIELDS), ...RELATIONSHIP_KIND.validate(values, { eventId }).errors]);
      await assertBelowLimit(RELATIONSHIP_KIND, relationships, eventId);
      const createdAt = now();
      return relationships.create(RELATIONSHIP_KIND.create({ ...values, createdAt }), { now: createdAt });
    },

    /** When the type changes, the priority follows unless it is given: none for a conflict, normal for a friendship. */
    async update(caller, eventId, relationshipId, input) {
      await access.requireEvent(caller, eventId);
      const relationship = await requireEntity(RELATIONSHIP_KIND, relationships, eventId, relationshipId);
      const changes = entityChanges(RELATIONSHIP_KIND, relationship, input);
      return Object.keys(changes).length === 0 ? relationship : relationships.update(relationship, changes, { now: now() });
    },

    async remove(caller, eventId, relationshipId) {
      await access.requireEvent(caller, eventId);
      const relationship = await requireEntity(RELATIONSHIP_KIND, relationships, eventId, relationshipId);
      await relationships.remove(relationship, { now: now() });
    },
  };
}
