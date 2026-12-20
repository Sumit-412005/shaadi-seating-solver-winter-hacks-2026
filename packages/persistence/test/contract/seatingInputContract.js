import { ConflictError, ENTITY_TYPE, NotFoundError } from '@shaadi/domain';
import { beforeEach, describe, expect, test } from 'vitest';
import { MAX_CASCADED_RELATIONSHIPS, MAX_UNLINKED_MEMBERS } from '../../src/index.js';
import { EVENT_ID, T1, aFamily, aGuest, aHistoryEntry, aRelationship, aTable, activationOf, anEvent, id, storeDraft } from '../helpers/fixtures.js';
import { failure, useRepositories } from './harness.js';

const now = T1;

/** Guests, families, tables and relationships: what a seating plan is computed from. */
export function defineSeatingInputContract(createTable) {
  const db = useRepositories(createTable);
  const dataVersion = async () => (await db.event()).dataVersion;

  describe('seating input', () => {
    test('every change of a family, guest, table or relationship increments dataVersion by one', async () => {
      const steps = [
        () => db.families.create(aFamily(1), { now }),
        () => db.families.update(aFamily(1), { name: 'Renamed' }, { now }),
        () => db.guests.create(aGuest(1, { familyId: id('fam', 1) }), { now }),
        () => db.guests.create(aGuest(2), { now }),
        () => db.guests.update(aGuest(2), { requiresWheelchair: true }, { now }),
        () => db.relationships.create(aRelationship(1, 2), { now }),
        () => db.relationships.update(aRelationship(1, 2), { priority: 3 }, { now }),
        () => db.tables.create(aTable(1), { now }),
        () => db.tables.update(aTable(1), { capacity: 12 }, { now }),
        () => db.families.changeMembers(aFamily(1), { join: [aGuest(2, { version: 2 })], leave: [] }, { now }),
        () => db.guests.updateRsvpBatch(EVENT_ID, [{ guest: aGuest(1), rsvpStatus: 'DECLINED' }], { now, history: aHistoryEntry(1) }),
        async () => db.relationships.remove(await db.relationships.get(EVENT_ID, aRelationship(1, 2).id), { now }),
        async () => db.tables.remove(await db.tables.get(EVENT_ID, id('tbl', 1)), { now }),
        () => db.guests.remove(EVENT_ID, id('gst', 2), { now }),
        () => db.families.remove(EVENT_ID, id('fam', 1), { now }),
      ];
      for (const [i, step] of steps.entries()) {
        await step();
        expect(await dataVersion(), `after step ${i}`).toBe(2 + i);
      }
      expect((await db.event()).version).toBe(1);
    });

    test('an entity reads back as it was written, and an update returns what is stored', async () => {
      await db.families.create(aFamily(1), { now });
      const guest = aGuest(1, { familyId: id('fam', 1), dietaryNotes: 'Jain', preferredZone: 'WARM', externalId: 'row 1' });
      await db.guests.create(guest, { now });
      expect(await db.guests.get(EVENT_ID, guest.id)).toEqual(guest);

      const updated = await db.guests.update(guest, { firstName: 'New', familyId: null }, { now });
      expect(updated).toEqual({ ...guest, firstName: 'New', familyId: null, version: 2, updatedAt: T1 });
      expect(await db.guests.get(EVENT_ID, guest.id)).toEqual(updated);

      const table = aTable(1, { positionX: 1.5 });
      await db.tables.create(table, { now });
      const changed = await db.tables.update(table, { wheelchairSlots: 2, zone: 'WARM' }, { now });
      expect(await db.tables.get(EVENT_ID, table.id)).toEqual(changed);

      expect(await db.guests.get(EVENT_ID, id('gst', 99))).toBeNull();
      expect(await db.relationships.get(EVENT_ID, 'rel_not-a-pair')).toBeNull();
    });

    test('the needs of a guest stay what they were, as booleans, also in the snapshot for the optimizer', async () => {
      const needs = ({ requiresWheelchair, requiresWarmSeating, preferredZone }) => ({ requiresWheelchair, requiresWarmSeating, preferredZone });
      const wheelchairOnly = { requiresWheelchair: true, requiresWarmSeating: false, preferredZone: 'WARM' };
      await db.guests.create(aGuest(1, wheelchairOnly), { now });
      await db.guests.create(aGuest(2, { requiresWheelchair: true, requiresWarmSeating: true }), { now });
      expect(needs(await db.guests.get(EVENT_ID, id('gst', 1)))).toEqual(wheelchairOnly);

      await db.guests.update(await db.guests.get(EVENT_ID, id('gst', 2)), { requiresWarmSeating: false, preferredZone: 'WARM' }, { now });
      expect((await db.events.loadSnapshot(EVENT_ID)).guests.map(needs)).toEqual([wheelchairOnly, wheelchairOnly]);
    });

    test('lists every entity of the event, ordered by ID, and of no other event', async () => {
      const other = id('evt', 2);
      await db.events.create(anEvent({ id: other }));
      await db.guests.create(aGuest(50, { eventId: other }), { now });
      for (const n of [9, 3, 12, 1, 7, 10, 2, 11, 8, 4, 6, 5]) await db.guests.create(aGuest(n), { now });
      expect((await db.guests.listAll(EVENT_ID)).map((g) => g.id)).toEqual(Array.from({ length: 12 }, (_, i) => id('gst', i + 1)));
      expect(await db.guests.count(EVENT_ID)).toBe(12);
      expect(await db.events.countEntities(EVENT_ID)).toEqual({ families: 0, guests: 12, relationships: 0, tables: 0 });
    });

    test('a failed write changes nothing, not even dataVersion', async () => {
      await db.guests.create(aGuest(1), { now });
      const before = await dataVersion();
      expect(await failure(db.guests.create(aGuest(1, { firstName: 'Copy' }), { now }))).toMatchObject({ code: 'DUPLICATE' });
      expect(await failure(db.guests.update(aGuest(1, { version: 5 }), { firstName: 'x' }, { now }))).toMatchObject({
        code: 'VERSION_CONFLICT',
        details: { entityType: 'GUEST', entityId: id('gst', 1), currentVersion: 1 },
      });
      expect(await failure(db.guests.update(aGuest(2), { firstName: 'x' }, { now }))).toBeInstanceOf(NotFoundError);
      expect(await failure(db.guests.create(aGuest(3, { familyId: id('fam', 9) }), { now }))).toMatchObject({
        code: 'INPUT_INVALID',
        details: { code: 'UNKNOWN_FAMILY_REFERENCE', ruleId: 'IV-04' },
      });
      expect(await failure(db.guests.update(aGuest(1), { familyId: id('fam', 9) }, { now }))).toMatchObject({ code: 'INPUT_INVALID' });
      expect(await db.guests.listAll(EVENT_ID)).toEqual([aGuest(1)]);
      expect(await dataVersion()).toBe(before);
    });

    test('nothing can be added to an event that does not exist', async () => {
      expect(await failure(db.guests.create(aGuest(1, { eventId: id('evt', 99) }), { now }))).toBeInstanceOf(NotFoundError);
      expect(await failure(db.tables.create(aTable(1, { eventId: id('evt', 99) }), { now }))).toBeInstanceOf(NotFoundError);
    });

    test('simultaneous additions all count', async () => {
      await Promise.all(Array.from({ length: 10 }, (_, i) => db.guests.create(aGuest(i + 1), { now })));
      expect(await db.guests.count(EVENT_ID)).toBe(10);
      expect(await dataVersion()).toBe(11);
    });
  });

  describe('families and their members', () => {
    beforeEach(async () => {
      for (const n of [1, 2]) await db.families.create(aFamily(n), { now });
      for (const [n, family] of [[1, 1], [2, 1], [3, 2], [4, null]]) await db.guests.create(aGuest(n, { familyId: family && id('fam', family) }), { now });
    });
    const familyOf = async (n) => (await db.guests.get(EVENT_ID, id('gst', n))).familyId;

    test('members join and leave together', async () => {
      const [one, , , four] = await db.guests.listAll(EVENT_ID);
      const changed = await db.families.changeMembers(aFamily(1), { join: [four], leave: [one] }, { now });
      expect(changed.map((g) => [g.id, g.familyId, g.version])).toEqual([[id('gst', 4), id('fam', 1), 2], [id('gst', 1), null, 2]]);
      expect(await db.guests.get(EVENT_ID, id('gst', 4))).toEqual(changed[0]);
    });

    test('if one member was changed meanwhile, nobody moves', async () => {
      const [one, , , four] = await db.guests.listAll(EVENT_ID);
      await db.guests.update(one, { firstName: 'Edited' }, { now });
      expect(await failure(db.families.changeMembers(aFamily(1), { join: [four], leave: [one] }, { now }))).toMatchObject({
        code: 'VERSION_CONFLICT',
        details: { entityId: id('gst', 1), currentVersion: 2 },
      });
      expect([await familyOf(1), await familyOf(4)]).toEqual([id('fam', 1), null]);
    });

    test('nobody can join a family that is gone', async () => {
      await db.families.remove(EVENT_ID, id('fam', 2), { now });
      const four = await db.guests.get(EVENT_ID, id('gst', 4));
      expect(await failure(db.families.changeMembers(aFamily(2), { join: [four], leave: [] }, { now }))).toBeInstanceOf(NotFoundError);
      expect(await familyOf(4)).toBeNull();
    });

    test('deleting a family keeps its guests and unlinks them', async () => {
      expect(await db.families.remove(EVENT_ID, id('fam', 1), { now })).toEqual({ unlinkedGuestIds: [id('gst', 1), id('gst', 2)] });
      expect(await db.families.get(EVENT_ID, id('fam', 1))).toBeNull();
      expect(await Promise.all([1, 2, 3, 4].map(familyOf))).toEqual([null, null, id('fam', 2), null]);
      expect(await failure(db.families.remove(EVENT_ID, id('fam', 1), { now }))).toBeInstanceOf(NotFoundError);
    });

    test('a guest who joins while the family is being deleted is unlinked too', async () => {
      const racing = db.withInterference(() => db.guests.create(aGuest(5, { familyId: id('fam', 1) }), { now }));
      expect((await racing.families.remove(EVENT_ID, id('fam', 1), { now })).unlinkedGuestIds).toEqual([1, 2, 5].map((n) => id('gst', n)));
      expect(await familyOf(5)).toBeNull();
    });

    test('a family that is too large for one transaction is refused as a whole', async () => {
      // With guest 3 the family has exactly as many members as one transaction can unlink.
      await db.imports.writeEntities(ENTITY_TYPE.GUEST, Array.from({ length: MAX_UNLINKED_MEMBERS - 1 }, (_, i) => aGuest(100 + i, { familyId: id('fam', 2) })));
      await db.guests.create(aGuest(500, { familyId: id('fam', 2) }), { now });
      const before = await dataVersion();
      expect(await failure(db.families.remove(EVENT_ID, id('fam', 2), { now }))).toMatchObject({ code: 'INPUT_INVALID', details: { linkedCount: MAX_UNLINKED_MEMBERS + 1 } });
      expect(await dataVersion()).toBe(before);
      expect(await familyOf(500)).toBe(id('fam', 2));

      await db.guests.remove(EVENT_ID, id('gst', 500), { now });
      expect((await db.families.remove(EVENT_ID, id('fam', 2), { now })).unlinkedGuestIds).toHaveLength(MAX_UNLINKED_MEMBERS);
    });
  });

  describe('relationships', () => {
    beforeEach(async () => {
      for (const n of [1, 2, 3]) await db.guests.create(aGuest(n), { now });
    });

    test('a guest pair has one relationship, whatever the order and the type it is given in', async () => {
      const friends = aRelationship(1, 2, { priority: 2 });
      await db.relationships.create(friends, { now });
      expect(await db.relationships.get(EVENT_ID, friends.id)).toEqual(friends);
      expect(await failure(db.relationships.create(aRelationship(2, 1, { type: 'CONFLICT' }), { now }))).toMatchObject({ code: 'DUPLICATE', statusCode: 409 });
      expect(await db.relationships.listAll(EVENT_ID)).toEqual([friends]);
    });

    test('both guests have to exist', async () => {
      expect(await failure(db.relationships.create(aRelationship(1, 9), { now }))).toMatchObject({
        code: 'INPUT_INVALID',
        details: { code: 'UNKNOWN_GUEST_REFERENCE', field: 'guestIdB' },
      });
      expect(await db.relationships.count(EVENT_ID)).toBe(0);
    });

    test('can be changed and deleted only with the right version', async () => {
      const created = await db.relationships.create(aRelationship(1, 2), { now });
      const conflict = await db.relationships.update(created, { type: 'CONFLICT', priority: null }, { now });
      expect(await db.relationships.get(EVENT_ID, created.id)).toEqual(conflict);
      expect(await failure(db.relationships.update(created, { notes: 'x' }, { now }))).toMatchObject({ code: 'VERSION_CONFLICT', details: { currentVersion: 2 } });
      expect(await failure(db.relationships.remove(created, { now }))).toBeInstanceOf(ConflictError);
      await db.relationships.remove(conflict, { now });
      expect(await db.relationships.count(EVENT_ID)).toBe(0);
    });

    test('deleting a guest deletes exactly the relationships of that guest', async () => {
      for (const [a, b] of [[1, 2], [2, 3], [1, 3]]) await db.relationships.create(aRelationship(a, b), { now });
      const { deletedRelationshipIds } = await db.guests.remove(EVENT_ID, id('gst', 2), { now });
      expect(deletedRelationshipIds).toEqual([aRelationship(1, 2).id, aRelationship(2, 3).id]);
      expect((await db.relationships.listAll(EVENT_ID)).map((r) => r.id)).toEqual([aRelationship(1, 3).id]);
      expect(await db.guests.get(EVENT_ID, id('gst', 2))).toBeNull();
      expect(await failure(db.guests.remove(EVENT_ID, id('gst', 2), { now }))).toBeInstanceOf(NotFoundError);
    });

    test('a relationship that is created while its guest is being deleted does not survive', async () => {
      const racing = db.withInterference(() => db.relationships.create(aRelationship(1, 2), { now }));
      await racing.guests.remove(EVENT_ID, id('gst', 1), { now });
      expect(await db.relationships.count(EVENT_ID)).toBe(0);
    });

    test('a deletion gives up with a conflict, and without a change, when the event never holds still', async () => {
      const restless = db.withTable({
        async transact(transact, actions) {
          const { version } = await db.guests.get(EVENT_ID, id('gst', 3));
          await db.guests.update(aGuest(3, { version }), { firstName: `v${version}` }, { now });
          return transact(actions);
        },
      });
      expect(await failure(restless.guests.remove(EVENT_ID, id('gst', 1), { now }))).toMatchObject({ code: 'VERSION_CONFLICT' });
      expect(await db.guests.get(EVENT_ID, id('gst', 1))).not.toBeNull();
    });

    test('a guest with too many relationships for one transaction is refused', async () => {
      const others = Array.from({ length: MAX_CASCADED_RELATIONSHIPS + 1 }, (_, i) => 100 + i);
      await db.imports.writeEntities(ENTITY_TYPE.GUEST, others.map((n) => aGuest(n)));
      await db.imports.writeEntities(ENTITY_TYPE.RELATIONSHIP, others.map((n) => aRelationship(1, n)));
      expect(await failure(db.guests.remove(EVENT_ID, id('gst', 1), { now }))).toMatchObject({ code: 'INPUT_INVALID' });
      await db.relationships.remove(aRelationship(1, 100), { now });
      expect((await db.guests.remove(EVENT_ID, id('gst', 1), { now })).deletedRelationshipIds).toHaveLength(MAX_CASCADED_RELATIONSHIPS);
    });
  });

  describe('RSVP batch', () => {
    const batch = (updates) => db.guests.updateRsvpBatch(EVENT_ID, updates, { now, history: aHistoryEntry(1) });

    test('updates 50 guests in one transaction, with one data version and one history entry', async () => {
      const guests = Array.from({ length: 50 }, (_, i) => aGuest(i + 1, { rsvpStatus: 'PENDING' }));
      await db.imports.writeEntities(ENTITY_TYPE.GUEST, guests);
      const result = await batch(guests.map((guest) => ({ guest, rsvpStatus: 'CONFIRMED' })));
      expect(result.every((g) => g.rsvpStatus === 'CONFIRMED' && g.version === 2)).toBe(true);
      expect(await db.guests.listAll(EVENT_ID)).toEqual(result);
      expect(await dataVersion()).toBe(2);
      expect(await db.historyEntries()).toEqual([aHistoryEntry(1)]);
    });

    test('a guest who already has the status keeps their version, but is still checked', async () => {
      for (const n of [1, 2]) await db.guests.create(aGuest(n), { now });
      const result = await batch([{ guest: aGuest(1), rsvpStatus: 'CONFIRMED' }, { guest: aGuest(2), rsvpStatus: 'DECLINED' }]);
      expect(result.map((g) => [g.rsvpStatus, g.version])).toEqual([['CONFIRMED', 1], ['DECLINED', 2]]);
      const outdated = batch([{ guest: aGuest(1, { version: 4 }), rsvpStatus: 'CONFIRMED' }, { guest: aGuest(2, { version: 2 }), rsvpStatus: 'PENDING' }]);
      expect(await failure(outdated)).toMatchObject({ code: 'VERSION_CONFLICT' });
      expect((await db.guests.get(EVENT_ID, id('gst', 2))).rsvpStatus).toBe('DECLINED');
    });

    test('names every guest that is in the way, and changes nobody', async () => {
      for (const n of [1, 2, 3]) await db.guests.create(aGuest(n), { now });
      const before = await dataVersion();
      const error = await failure(
        batch([
          { guest: aGuest(1, { version: 7 }), rsvpStatus: 'DECLINED' },
          { guest: aGuest(2), rsvpStatus: 'DECLINED' },
          { guest: aGuest(3, { version: 8 }), rsvpStatus: 'DECLINED' },
        ]),
      );
      expect(error).toMatchObject({ code: 'VERSION_CONFLICT', statusCode: 409 });
      expect(error.details.map((d) => [d.entityId, d.currentVersion])).toEqual([[id('gst', 1), 1], [id('gst', 3), 1]]);
      expect((await db.guests.listAll(EVENT_ID)).map((g) => g.rsvpStatus)).toEqual(['CONFIRMED', 'CONFIRMED', 'CONFIRMED']);
      expect(await dataVersion()).toBe(before);
      expect(await db.historyEntries()).toEqual([]);
    });
  });

  describe('deleting a table', () => {
    let active;
    beforeEach(async () => {
      await db.tables.create(aTable(1), { now });
      active = await db.plans.activate(activationOf(await storeDraft(db, 1), { validatedDataVersion: 2 }));
    });

    test('works when the active plan is still the one it was checked against', async () => {
      await db.tables.remove(aTable(1), { now, unusedBy: { activePlanId: active.id, planVersion: active.version } });
      expect(await db.tables.get(EVENT_ID, id('tbl', 1))).toBeNull();
    });

    test('works without that check, too', async () => {
      await db.tables.remove(aTable(1), { now });
      expect(await db.tables.get(EVENT_ID, id('tbl', 1))).toBeNull();
    });

    test.each([
      ['another plan is active by now', () => ({ activePlanId: null, planVersion: null })],
      ['the active plan was edited', () => ({ activePlanId: active.id, planVersion: active.version + 1 })],
    ])('is refused when %s', async (_, unusedBy) => {
      expect(await failure(db.tables.remove(aTable(1), { now, unusedBy: unusedBy() }))).toMatchObject({ code: 'VERSION_CONFLICT', statusCode: 409 });
      expect(await db.tables.get(EVENT_ID, id('tbl', 1))).toEqual(aTable(1));
      expect(await dataVersion()).toBe(2);
    });
  });
}
