import { ConflictError, EVENT_STATUS, InputValidationError, NotFoundError } from '@shaadi/domain';
import { beforeEach, describe, expect, test } from 'vitest';
import { PartialWriteError } from '../../src/index.js';
import { countAll } from '../../src/queries.js';
import { EVENT_ID, OWNER, T1, aFamily, aGuest, aJob, aPlan, aRelationship, aTable, anEvent, anImport, id, storeDraft } from '../helpers/fixtures.js';
import { failure, useRepositories } from './harness.js';

const now = T1;

/** Events, the seating snapshot and event deletion. */
export function defineEventContract(createTable) {
  const db = useRepositories(createTable);

  describe('events', () => {
    test('stores an event and returns it without storage attributes', async () => {
      expect(await db.events.get(EVENT_ID)).toEqual(anEvent());
      expect(await db.events.get(id('evt', 99))).toBeNull();
    });

    test('a second event with the same ID is a duplicate', async () => {
      expect(await failure(db.events.create(anEvent({ name: 'Other' })))).toMatchObject({ code: 'DUPLICATE', statusCode: 409 });
      expect((await db.event()).name).toBe('Test wedding');
    });

    test('a metadata change increments version but not dataVersion', async () => {
      const updated = await db.events.update(anEvent(), { name: 'Renamed', venueName: 'Hall' }, { now });
      expect(updated).toEqual(anEvent({ name: 'Renamed', venueName: 'Hall', version: 2, updatedAt: T1 }));
      expect(await db.event()).toEqual(updated);
    });

    test('of two edits of the same version, one wins and the other learns the current version', async () => {
      const results = await Promise.allSettled(['First', 'Second'].map((name) => db.events.update(anEvent(), { name }, { now })));
      const rejected = results.filter((r) => r.status === 'rejected');
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toMatchObject({ code: 'VERSION_CONFLICT', statusCode: 409, details: { currentVersion: 2 } });
      expect(await db.event()).toEqual(results.find((r) => r.status === 'fulfilled').value);
    });

    test('editing an event that does not exist is a 404', async () => {
      expect(await failure(db.events.update(anEvent({ id: id('evt', 99) }), { name: 'x' }, { now }))).toBeInstanceOf(NotFoundError);
    });

    test('lists only the events of one owner, newest first, page by page', async () => {
      for (let n = 2; n <= 12; n++) {
        await db.events.create(anEvent({ id: id('evt', n), ownerId: n % 3 === 0 ? 'someone-else' : OWNER, createdAt: `2026-12-18T10:00:${String(n).padStart(2, '0')}.000Z` }));
      }
      const mine = [11, 10, 8, 7, 5, 4, 2, 1].map((n) => id('evt', n));
      const pages = [];
      let cursor = null;
      do {
        const page = await db.events.listByOwner(OWNER, { limit: 3, cursor });
        pages.push(page.items.map((event) => event.id));
        cursor = page.nextCursor;
      } while (cursor);
      expect(pages).toEqual([mine.slice(0, 3), mine.slice(3, 6), mine.slice(6)]);

      const exact = await db.events.listByOwner(OWNER, { limit: 8 });
      expect(exact.items.map((event) => event.id)).toEqual(mine);
      expect(exact.nextCursor).toBeNull();
      expect(await db.events.listByOwner('nobody', { limit: 3 })).toEqual({ items: [], nextCursor: null });
    });

    test("a cursor from another owner's list shows nothing of that owner", async () => {
      for (let n = 2; n <= 6; n++) await db.events.create(anEvent({ id: id('evt', n), ownerId: 'someone-else', createdAt: `2026-12-18T11:00:0${n}.000Z` }));
      const { nextCursor } = await db.events.listByOwner('someone-else', { limit: 1 });
      const { items } = await db.events.listByOwner(OWNER, { limit: 10, cursor: nextCursor });
      expect(items.map((event) => event.ownerId)).toEqual([OWNER]);
    });

    test.each(['', 'nonsense', '%%%', Buffer.from('JOB#1').toString('base64url'), 'x'.repeat(2000), 5])('rejects the cursor %s', async (cursor) => {
      expect(await failure(db.events.listByOwner(OWNER, { limit: 3, cursor }))).toBeInstanceOf(InputValidationError);
    });

    test('a returned event is a copy: changing it does not change the stored one', async () => {
      const event = await db.event();
      event.optimizerDefaults.budget.restarts = 99;
      event.name = 'changed';
      expect(await db.event()).toEqual(anEvent());
    });
  });

  describe('seating snapshot', () => {
    test('contains everything, across pages', async () => {
      await db.families.create(aFamily(1), { now });
      for (let n = 1; n <= 16; n++) await db.guests.create(aGuest(n), { now });
      await db.relationships.create(aRelationship(1, 2), { now });
      await db.tables.create(aTable(1), { now });
      await storeDraft(db, 1);
      const snapshot = await db.events.loadSnapshot(EVENT_ID);
      expect(snapshot).toEqual({
        event: await db.event(),
        families: [aFamily(1)],
        guests: Array.from({ length: 16 }, (_, i) => aGuest(i + 1)),
        relationships: [aRelationship(1, 2)],
        tables: [aTable(1)],
      });
      expect(snapshot.event.dataVersion).toBe(20);
      expect(await db.events.loadSnapshot(id('evt', 99))).toBeNull();
    });

    test('is read again when the data changes in between, so it never mixes two states', async () => {
      for (const n of [1, 2]) await db.guests.create(aGuest(n), { now });
      await db.relationships.create(aRelationship(1, 2), { now });
      let pending = true;
      const racing = db.withTable({
        async query(query, input) {
          const page = await query(input);
          // The guests have been read. Before the snapshot is complete, one of them is deleted.
          if (pending && input.skPrefix === 'GUEST#') {
            pending = false;
            await db.guests.remove(EVENT_ID, id('gst', 1), { now });
          }
          return page;
        },
      });
      const snapshot = await racing.events.loadSnapshot(EVENT_ID);
      expect(snapshot.guests.map((g) => g.id)).toEqual([id('gst', 2)]);
      expect(snapshot.relationships).toEqual([]);
      expect(snapshot.event.dataVersion).toBe((await db.event()).dataVersion);
    });

    test('gives up with a conflict when the data never holds still', async () => {
      await db.guests.create(aGuest(1), { now });
      let version = 1;
      const restless = db.withTable({
        async query(query, input) {
          if (input.skPrefix === 'GUEST#') await db.guests.update(aGuest(1, { version: version++ }), { firstName: 'x' }, { now });
          return query(input);
        },
      });
      expect(await failure(restless.events.loadSnapshot(EVENT_ID))).toBeInstanceOf(ConflictError);
    });
  });

  describe('event deletion', () => {
    beforeEach(async () => {
      await db.families.create(aFamily(1), { now });
      for (let n = 1; n <= 9; n++) await db.guests.create(aGuest(n), { now });
      await db.jobs.create(aJob(1));
      await storeDraft(db, 1, { assignments: 30 });
      const other = anEvent({ id: id('evt', 2) });
      await db.events.create(other);
      await db.guests.create(aGuest(50, { eventId: other.id }), { now });
    });
    /** Every stored item of the event, over all pages. */
    const remaining = async () =>
      (await countAll(db.table, { pk: `EVENT#${EVENT_ID}` })) + (await countAll(db.table, { pk: `PLAN#${id('pln', 1)}` }));

    test('hides the event at once, and deletes everything of it and nothing else', async () => {
      expect(await remaining()).toBe(43);
      expect((await db.events.markDeleting(EVENT_ID, { now })).status).toBe(EVENT_STATUS.DELETING);
      expect((await db.events.listByOwner(OWNER, { limit: 10 })).items.map((event) => event.id)).toEqual([id('evt', 2)]);
      expect((await db.events.markDeleting(EVENT_ID, { now })).status).toBe(EVENT_STATUS.DELETING);

      // event, family, 9 guests, job, plan, 30 assignments
      expect(await db.events.purge(EVENT_ID)).toEqual({ deletedItems: 43 });
      expect(await db.event()).toBeNull();
      expect(await remaining()).toBe(0);
      expect(await db.guests.listAll(id('evt', 2))).toHaveLength(1);
      expect(await db.events.purge(EVENT_ID)).toEqual({ deletedItems: 0 });
      expect(await failure(db.events.markDeleting(EVENT_ID, { now }))).toBeInstanceOf(NotFoundError);
    });

    test('from then on, nothing can be added or changed', async () => {
      await db.events.markDeleting(EVENT_ID, { now });
      const attempts = [
        db.events.update(anEvent(), { name: 'x' }, { now }),
        db.guests.create(aGuest(20), { now }),
        db.guests.update(aGuest(1), { firstName: 'x' }, { now }),
        db.guests.remove(EVENT_ID, id('gst', 1), { now }),
        db.imports.begin(anImport(1), { now }),
        db.jobs.create(aJob(2)),
        db.plans.stageHeader(aPlan(2)),
      ];
      for (const error of await Promise.all(attempts.map(failure))) expect(error).toBeInstanceOf(NotFoundError);
      expect(await db.guests.count(EVENT_ID)).toBe(9);
    });

    test('an event that is still active is never purged', async () => {
      expect(await failure(db.events.purge(EVENT_ID))).toMatchObject({ code: 'INTERNAL_INVARIANT_ERROR' });
      expect(await db.guests.count(EVENT_ID)).toBe(9);
    });

    test('an interrupted purge keeps the event item, so that it can be repeated', async () => {
      await db.events.markDeleting(EVENT_ID, { now });
      let calls = 0;
      const failing = db.withTable({
        async batchWrite(batchWrite, requests) {
          calls += 1;
          if (calls > 1) throw new Error('connection lost');
          return batchWrite(requests);
        },
      });
      expect(await failure(failing.events.purge(EVENT_ID))).toBeInstanceOf(PartialWriteError);
      expect((await db.event()).status).toBe(EVENT_STATUS.DELETING);
      expect(await remaining()).toBe(43 - 25);
      await db.events.purge(EVENT_ID);
      expect(await db.event()).toBeNull();
      expect(await remaining()).toBe(0);
    });

    test('assignments whose plan is gone can be removed on their own', async () => {
      await db.plans.deleteAssignments(id('pln', 1));
      expect(await db.plans.getAssignments(id('pln', 1))).toEqual([]);
    });
  });
}
