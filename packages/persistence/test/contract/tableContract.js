import { beforeEach, describe, expect, test } from 'vitest';
import { GSI1 } from '../../src/keys.js';
import { ConditionFailedError, allOf, anyOf, equals, isOneOf, itemExists, itemNotExists } from '../../src/table/actions.js';

const key = (PK, SK) => ({ PK, SK });
const put = (PK, SK, rest = {}, condition) => ({ kind: 'put', item: { PK, SK, ...rest }, condition });

/**
 * What every `TableGateway` has to do, whatever it is built on.
 * @param {(options?: { maxPageItems?: number }) => import('../../src/table/actions.js').TableGateway} createTable
 */
export function defineTableContract(createTable) {
  describe('table gateway', () => {
    let table;
    beforeEach(() => {
      table = createTable();
    });

    const failedIndexes = (promise) =>
      promise.then(
        () => null,
        (error) => {
          expect(error).toBeInstanceOf(ConditionFailedError);
          return error.failedIndexes;
        },
      );

    test('returns what was stored, without undefined properties, and null for a missing item', async () => {
      const value = { text: 'ä "quoted" 漢', empty: '', none: null, yes: true, number: -1.25, list: [1, { a: [] }], map: { nested: { deep: 'x' } } };
      await table.write(put('A', '1', { ...value, gone: undefined }));
      const item = await table.get(key('A', '1'));
      expect(item).toEqual({ PK: 'A', SK: '1', ...value });
      expect(Object.keys(item)).not.toContain('gone');
      expect(await table.get(key('A', '2'))).toBeNull();
    });

    test('never shares references with the caller', async () => {
      const item = { PK: 'A', SK: '1', list: [{ n: 1 }] };
      await table.write({ kind: 'put', item });
      item.list[0].n = 99;
      const first = await table.get(key('A', '1'));
      expect(first.list[0].n).toBe(1);
      first.list[0].n = 42;
      (await table.query({ pk: 'A' })).items[0].list.push('x');
      const updated = await table.write({ kind: 'update', key: key('A', '1'), set: { other: [1] }, condition: itemExists() });
      updated.other.push(2);
      expect(await table.get(key('A', '1'))).toEqual({ PK: 'A', SK: '1', list: [{ n: 1 }], other: [1] });
    });

    test('creates an item only once when asked to', async () => {
      await table.write(put('A', '1', { n: 1 }, itemNotExists()));
      expect(await failedIndexes(table.write(put('A', '1', { n: 2 }, itemNotExists())))).toEqual([0]);
      expect((await table.get(key('A', '1'))).n).toBe(1);
    });

    test('an update changes, counts and removes attributes, and returns the new item', async () => {
      await table.write(put('A', '1', { status: 'OLD', version: 4, kept: 'k', dropped: 'd' }));
      const updated = await table.write({
        kind: 'update',
        key: key('A', '1'),
        set: { status: 'NEW', name: { zone: 'WARM' } },
        add: { version: 1 },
        remove: ['dropped'],
        condition: equals('version', 4),
      });
      expect(updated).toEqual({ PK: 'A', SK: '1', status: 'NEW', name: { zone: 'WARM' }, version: 5, kept: 'k' });
      expect(await table.get(key('A', '1'))).toEqual(updated);
    });

    test('an update never creates an item', async () => {
      const update = { kind: 'update', key: key('A', '1'), set: { n: 1 } };
      expect(await failedIndexes(table.write({ ...update, condition: itemExists() }))).toEqual([0]);
      expect(await failedIndexes(table.write({ ...update, condition: equals('version', 1) }))).toEqual([0]);
      await expect(table.write(update)).rejects.toThrow(/needs a condition/);
      expect(await table.get(key('A', '1'))).toBeNull();
    });

    test('evaluates every kind of condition', async () => {
      await table.write(put('A', '1', { status: 'DRAFT', version: 3, plan: null }));
      const holds = async (condition, SK = '1') => (await failedIndexes(table.transact([{ kind: 'check', key: key('A', SK), condition }]))) === null;
      expect(await holds(itemExists())).toBe(true);
      expect(await holds(itemExists(), '2')).toBe(false);
      expect(await holds(itemNotExists())).toBe(false);
      expect(await holds(itemNotExists(), '2')).toBe(true);
      expect(await holds(equals('version', 3))).toBe(true);
      expect(await holds(equals('version', '3'))).toBe(false);
      expect(await holds(equals('plan', null))).toBe(true);
      expect(await holds(equals('missing', null))).toBe(false);
      expect(await holds(isOneOf('status', ['ACTIVE', 'DRAFT']))).toBe(true);
      expect(await holds(isOneOf('status', ['ACTIVE']))).toBe(false);
      expect(await holds(allOf(equals('version', 3), isOneOf('status', ['DRAFT'])))).toBe(true);
      expect(await holds(allOf(equals('version', 4), isOneOf('status', ['DRAFT'])))).toBe(false);
      expect(await holds(anyOf(itemNotExists(), equals('status', 'DRAFT')))).toBe(true);
      expect(await holds(anyOf(itemNotExists(), equals('status', 'ACTIVE')))).toBe(false);
      expect(await holds(anyOf(itemNotExists(), equals('status', 'ACTIVE')), '2')).toBe(true);
      expect(await holds(allOf(anyOf(equals('version', 1), equals('version', 3)), equals('status', 'DRAFT')))).toBe(true);
    });

    test('a transaction writes everything, or nothing and names every failed condition', async () => {
      await table.write(put('A', '1', { version: 1 }));
      await table.write(put('A', '2', { version: 1 }));
      const actions = (expected) => [
        { kind: 'update', key: key('A', '1'), add: { version: 1 }, condition: equals('version', 1) },
        { kind: 'delete', key: key('A', '2'), condition: equals('version', expected) },
        put('B', '1', { n: 1 }, itemNotExists()),
        { kind: 'check', key: key('C', '1'), condition: expected === 1 ? itemNotExists() : itemExists() },
      ];
      expect(await failedIndexes(table.transact(actions(7)))).toEqual([1, 3]);
      expect((await table.get(key('A', '1'))).version).toBe(1);
      expect(await table.get(key('A', '2'))).not.toBeNull();
      expect(await table.get(key('B', '1'))).toBeNull();

      await table.transact(actions(1));
      expect((await table.get(key('A', '1'))).version).toBe(2);
      expect(await table.get(key('A', '2'))).toBeNull();
      expect((await table.get(key('B', '1'))).n).toBe(1);
    });

    /** Every stored item of the partitions these tests use. */
    const everything = async () => (await Promise.all(['A', 'B', 'C'].map((pk) => table.query({ pk })))).flatMap((page) => page.items);

    test('a counter that does not exist is an error, and nothing is written', async () => {
      await table.write(put('A', '1', { n: 1 }));
      await expect(
        table.transact([put('B', '1'), { kind: 'update', key: key('A', '1'), add: { version: 1 }, condition: itemExists() }]),
      ).rejects.toThrow();
      expect(await table.get(key('B', '1'))).toBeNull();
      expect(await table.get(key('A', '1'))).toEqual({ PK: 'A', SK: '1', n: 1 });
    });

    // Conditions are not the only thing that can go wrong in a transaction: an action whose condition
    // holds can still be impossible. Whichever action that is, the others must not be stored.
    test.each([
      ['not a number', () => put('C', '1', { n: Number.NaN })],
      ['infinite', () => put('C', '1', { deep: [{ n: Infinity }] })],
      ['a class instance', () => put('C', '1', { at: new Date(0) })],
      ['too large', () => put('C', '1', { text: 'x'.repeat(401 * 1024) })],
      ['an update that makes the item too large', () => ({ kind: 'update', key: key('A', '2'), set: { text: 'x'.repeat(401 * 1024) }, condition: itemExists() })],
    ])('a value that cannot be stored (%s) fails the whole transaction, wherever it stands', async (_, impossible) => {
      await table.write(put('A', '1', { n: 1, version: 1 }));
      await table.write(put('A', '2', { n: 2 }));
      const before = await everything();
      const good = [
        put('B', '1', { n: 1 }, itemNotExists()),
        { kind: 'update', key: key('A', '1'), add: { version: 1 }, condition: equals('version', 1) },
        { kind: 'delete', key: key('C', '2') },
      ];
      for (let position = 0; position <= good.length; position++) {
        await expect(table.transact(good.toSpliced(position, 0, impossible()))).rejects.toThrow();
        expect(await everything(), `failing action at position ${position}`).toEqual(before);
      }
      await table.transact(good);
      expect((await table.get(key('A', '1'))).version).toBe(2);
    });

    test.each([1, 3, 1000])('queries one partition by prefix, in order, page by page (at most %i items per page)', async (maxPageItems) => {
      table = createTable({ maxPageItems });
      for (const SK of ['X#3', 'X#1', 'Y#1', 'X#10', 'X#2', 'W']) await table.write(put('A', SK, { sk: SK }));
      await table.write(put('B', 'X#5'));

      const read = async (query) => {
        const keys = [];
        let startKey = null;
        do {
          const page = await table.query({ ...query, startKey });
          expect(page.items.length).toBeLessThanOrEqual(Math.min(maxPageItems, query.limit ?? Infinity));
          keys.push(...page.items.map((item) => item.SK));
          startKey = page.lastKey;
        } while (startKey);
        return keys;
      };
      expect(await read({ pk: 'A', skPrefix: 'X#' })).toEqual(['X#1', 'X#10', 'X#2', 'X#3']);
      expect(await read({ pk: 'A', skPrefix: 'X#', descending: true })).toEqual(['X#3', 'X#2', 'X#10', 'X#1']);
      expect(await read({ pk: 'A', skPrefix: 'X#', limit: 2 })).toEqual(['X#1', 'X#10', 'X#2', 'X#3']);
      expect(await read({ pk: 'A' })).toEqual(['W', 'X#1', 'X#10', 'X#2', 'X#3', 'Y#1']);
      expect(await read({ pk: 'A', skPrefix: 'Z#' })).toEqual([]);

      let count = 0;
      let startKey = null;
      do {
        const page = await table.count({ pk: 'A', skPrefix: 'X#', startKey });
        count += page.count;
        startKey = page.lastKey;
      } while (startKey);
      expect(count).toBe(4);
    });

    test('a keys-only query returns nothing but the keys', async () => {
      await table.write(put('A', '1', { secret: 'x' }));
      expect((await table.query({ pk: 'A', keysOnly: true })).items).toEqual([{ PK: 'A', SK: '1' }]);
    });

    test('the index lists items by its own keys, and only items that have them', async () => {
      await table.write(put('A', '1', { GSI1PK: 'O', GSI1SK: 'E#2' }));
      await table.write(put('B', '1', { GSI1PK: 'O', GSI1SK: 'E#1' }));
      await table.write(put('C', '1', { GSI1PK: 'P', GSI1SK: 'E#3' }));
      await table.write(put('D', '1'));
      const query = { index: GSI1, pk: 'O', skPrefix: 'E#', descending: true };
      const first = await table.query({ ...query, limit: 1 });
      expect(first.items.map((item) => item.PK)).toEqual(['A']);
      const second = await table.query({ ...query, limit: 1, startKey: first.lastKey });
      expect(second.items.map((item) => item.PK)).toEqual(['B']);

      await table.write({ kind: 'update', key: key('A', '1'), remove: ['GSI1PK', 'GSI1SK'], condition: itemExists() });
      expect((await table.query(query)).items.map((item) => item.PK)).toEqual(['B']);
    });

    test('a batch puts and deletes without conditions', async () => {
      await table.write(put('A', '1', { n: 1 }));
      const result = await table.batchWrite([{ delete: key('A', '1') }, { put: { PK: 'A', SK: '2', n: 2 } }, { delete: key('A', 'missing') }]);
      expect(result).toEqual({ unprocessed: [] });
      expect((await table.query({ pk: 'A' })).items).toEqual([{ PK: 'A', SK: '2', n: 2 }]);
    });

    test.each([
      ['no request', () => []],
      ['more than 25 requests', () => Array.from({ length: 26 }, (_, i) => ({ put: { PK: 'B', SK: String(i) } }))],
      ['the same key twice', () => [{ put: { PK: 'B', SK: '1' } }, { delete: key('B', '1') }]],
      ['a value that cannot be stored', () => [{ put: { PK: 'B', SK: '1' } }, { put: { PK: 'B', SK: '2', n: Number.NaN } }]],
    ])('a batch with %s is refused as a whole', async (_, requests) => {
      await table.write(put('A', '1', { n: 1 }));
      await expect(table.batchWrite(requests())).rejects.toThrow();
      expect(await everything()).toEqual([{ PK: 'A', SK: '1', n: 1 }]);
    });
  });
}
