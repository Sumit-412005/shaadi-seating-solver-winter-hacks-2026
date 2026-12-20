import { ENTITY_TYPE, ID_PREFIX, isValidEntityId } from '@shaadi/domain';
import { MAX_MEMBER_CHANGES } from '../config.js';
import { FAMILY_KIND } from '../validation/entityKinds.js';
import { assertNoIssues, isObject, unknownFieldIssues, versionIssues } from '../validation/fields.js';
import { assertBelowLimit, entityChanges, matchesText, newEntity, requireEntity } from './entities.js';
import { readGuestsAtVersion } from './guestVersions.js';

const INVALID_MEMBER_CHANGE = 'The change of the family members is not valid.';

/** @returns {{ add: Array<{ guestId: string, version: number }>, remove: Array<{ guestId: string, version: number }> }} */
function parseMemberChanges(input) {
  const { add = [], remove = [] } = input;
  const issues = unknownFieldIssues(input, ['add', 'remove']);
  const seen = new Set();
  for (const [field, list] of Object.entries({ add, remove })) {
    if (!Array.isArray(list)) {
      issues.push({ code: 'INVALID_LIST', field, message: `"${field}" must be a list of guests.` });
      continue;
    }
    list.forEach((entry, i) => {
      const path = `${field}[${i}]`;
      if (!isObject(entry) || !isValidEntityId(entry.guestId, ID_PREFIX.GUEST)) {
        issues.push({ code: 'INVALID_ID', field: `${path}.guestId`, message: `"${path}" needs the ID of a guest.` });
        return;
      }
      if (seen.has(entry.guestId)) issues.push({ code: 'DUPLICATE_GUEST_ID', field: `${path}.guestId`, message: `Guest "${entry.guestId}" is listed more than once.` });
      seen.add(entry.guestId);
      issues.push(...unknownFieldIssues(entry, ['guestId', 'version'], `${path}.`), ...versionIssues(entry.version, `${path}.version`));
    });
  }
  const size = [add, remove].flat().length;
  if (size === 0) issues.push({ code: 'EMPTY_CHANGE', message: 'List at least one guest under "add" or "remove".' });
  if (size > MAX_MEMBER_CHANGES) issues.push({ code: 'TOO_MANY_GUESTS', message: `One request can change at most ${MAX_MEMBER_CHANGES} guests.` });
  assertNoIssues(INVALID_MEMBER_CHANGE, issues);
  return { add, remove };
}

/**
 * Families and their members (`FR-02`).
 * @param {import('./index.js').ServiceContext} context
 */
export function createFamilyService({ repositories, access, now, newId }) {
  const { families, guests } = repositories;

  return {
    /** @param {{ side?: string, search?: string }} filters */
    async list(caller, eventId, { side, search }) {
      await access.requireEvent(caller, eventId);
      return (await families.listAll(eventId)).filter((family) => (!side || family.side === side) && (!search || matchesText(search, family.name)));
    },

    async get(caller, eventId, familyId) {
      await access.requireEvent(caller, eventId);
      const family = await requireEntity(FAMILY_KIND, families, eventId, familyId);
      return { family, members: (await guests.listAll(eventId)).filter((guest) => guest.familyId === familyId) };
    },

    async create(caller, eventId, input) {
      await access.requireEvent(caller, eventId);
      const family = newEntity(FAMILY_KIND, input, { eventId, now: now(), newId });
      await assertBelowLimit(FAMILY_KIND, families, eventId);
      return families.create(family, { now: family.createdAt });
    },

    async update(caller, eventId, familyId, input) {
      await access.requireEvent(caller, eventId);
      const family = await requireEntity(FAMILY_KIND, families, eventId, familyId);
      const changes = entityChanges(FAMILY_KIND, family, input);
      return Object.keys(changes).length === 0 ? family : families.update(family, changes, { now: now() });
    },

    /** Delete a family. Its guests stay, without a family. */
    async remove(caller, eventId, familyId) {
      await access.requireEvent(caller, eventId);
      await families.remove(eventId, familyId, { now: now() });
    },

    /**
     * Add guests to a family and remove others, all or nothing. A guest who belongs to another family
     * moves; adding a member again changes nothing.
     * @returns {Promise<{ family: object, guests: Array<object> }>} All guests of the request.
     */
    async changeMembers(caller, eventId, familyId, input) {
      await access.requireEvent(caller, eventId);
      const { add, remove } = parseMemberChanges(input);
      const family = await requireEntity(FAMILY_KIND, families, eventId, familyId);
      const requested = await readGuestsAtVersion(guests, eventId, [...add, ...remove], 'so no family member was changed');
      const toLeave = requested.slice(add.length);
      assertNoIssues(
        INVALID_MEMBER_CHANGE,
        toLeave
          .filter((guest) => guest.familyId !== familyId)
          .map((guest) => ({ code: 'NOT_A_FAMILY_MEMBER', entityType: ENTITY_TYPE.GUEST, entityId: guest.id, message: `Guest "${guest.id}" is not a member of this family.` })),
      );
      const toJoin = requested.slice(0, add.length).filter((guest) => guest.familyId !== familyId);
      const changed = toJoin.length + toLeave.length === 0 ? [] : await families.changeMembers(family, { join: toJoin, leave: toLeave }, { now: now() });
      const changedById = new Map(changed.map((guest) => [guest.id, guest]));
      return { family, guests: requested.map((guest) => changedById.get(guest.id) ?? guest) };
    },
  };
}
