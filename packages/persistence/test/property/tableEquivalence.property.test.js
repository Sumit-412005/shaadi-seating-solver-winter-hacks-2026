import * as fc from 'fast-check';
import { expect, test } from 'vitest';
import { createDynamoTable, createInMemoryTable } from '../../src/index.js';
import { ConditionFailedError, allOf, anyOf, equals, isOneOf, itemExists, itemNotExists } from '../../src/table/actions.js';
import { createFakeDynamoDb } from '../helpers/fakeDynamoDb.js';

/*
 * Services are tested on the in-memory table and will run on DynamoDB. These tests compare the two on
 * random operations, including ones that fail halfway.
 */

const ATTRIBUTES = ['status', 'version', 'name'];
const KEYS = ['A', 'B'].flatMap((PK) => ['X#1', 'X#2', 'Y#1'].map((SK) => ({ PK, SK })));
const key = fc.constantFrom(...KEYS);
const scalar = fc.constantFrom(null, true, '', 'ACTIVE', 'DRAFT', 0, 1, 2, -1.5);
const value = fc.oneof({ weight: 4, arbitrary: scalar }, fc.constantFrom([], [1, { a: null }], { nested: { list: ['x'] } }));

const { condition } = fc.letrec((tie) => ({
  condition: fc.oneof(
    { maxDepth: 2, withCrossShrink: true },
    fc.constant(itemExists()),
    fc.constant(itemNotExists()),
    fc.tuple(fc.constantFrom(...ATTRIBUTES), scalar).map(([name, v]) => equals(name, v)),
    fc.tuple(fc.constantFrom(...ATTRIBUTES), fc.array(scalar, { minLength: 1, maxLength: 3 })).map(([name, values]) => isOneOf(name, values)),
    fc.array(tie('condition'), { minLength: 1, maxLength: 3 }).map((terms) => allOf(...terms)),
    fc.array(tie('condition'), { minLength: 1, maxLength: 3 }).map((terms) => anyOf(...terms)),
  ),
}));

const attributes = fc.dictionary(fc.constantFrom(...ATTRIBUTES), value);
const put = fc
  .tuple(key, attributes, fc.option(condition, { nil: undefined }))
  .map(([k, rest, c]) => ({ kind: 'put', item: { ...rest, ...k }, condition: c }));
const update = fc
  // Often a condition that holds: only then does it matter whether the change itself is possible.
  .tuple(key, fc.oneof(fc.constant(itemExists()), condition), fc.shuffledSubarray(ATTRIBUTES, { minLength: 1 }), fc.array(fc.constantFrom('set', 'add', 'remove'), { minLength: 3, maxLength: 3 }), value)
  .map(([k, c, names, kinds, v]) => {
    const of = (kind) => names.filter((_, i) => kinds[i] === kind);
    return { kind: 'update', key: k, condition: c, set: Object.fromEntries(of('set').map((n) => [n, v])), add: Object.fromEntries(of('add').map((n) => [n, 1])), remove: of('remove') };
  });
const remove = fc.tuple(key, fc.option(condition, { nil: undefined })).map(([k, c]) => ({ kind: 'delete', key: k, condition: c }));
const check = fc.tuple(key, condition).map(([k, c]) => ({ kind: 'check', key: k, condition: c }));

const idOf = ({ PK, SK }) => `${PK} ${SK}`;
const operation = fc.oneof(
  fc.oneof(put, update, remove).map((action) => ({ method: 'write', argument: action })),
  fc
    .uniqueArray(fc.oneof(put, update, remove, check), { minLength: 1, maxLength: 4, selector: (action) => idOf(action.item ?? action.key) })
    .map((actions) => ({ method: 'transact', argument: actions })),
  fc
    .uniqueArray(fc.oneof(put.map(({ item }) => ({ put: item })), key.map((k) => ({ delete: k }))), { minLength: 1, maxLength: 4, selector: (request) => idOf(request.put ?? request.delete) })
    .map((requests) => ({ method: 'batchWrite', argument: requests })),
  fc
    .record({ pk: fc.constantFrom('A', 'B'), skPrefix: fc.constantFrom(undefined, 'X#', 'Y#'), descending: fc.boolean(), limit: fc.constantFrom(undefined, 1, 2), keysOnly: fc.boolean() })
    .map((query) => ({ method: 'query', argument: query })),
);

/** Items that exist before the first operation; without them most conditions would simply fail. */
const initialItems = fc.tuple(...KEYS.map((k) => fc.option(attributes.map((rest) => ({ ...rest, ...k })), { freq: 4 }))).map((items) => items.filter(Boolean));

/** What an operation returned, or how it failed. Error texts may differ between the two tables. */
const outcome = (table, { method, argument }) =>
  table[method](argument).then(
    (result) => ({ result: result ?? null }),
    (error) => (error instanceof ConditionFailedError ? { failedIndexes: error.failedIndexes } : { impossible: true }),
  );

const contents = async (table) => (await Promise.all(['A', 'B'].map((pk) => table.query({ pk })))).flatMap((page) => page.items);

test('the in-memory table and the DynamoDB adapter answer every sequence of operations alike', async () => {
  const seen = { result: 0, failedIndexes: 0, impossible: 0 };
  await fc.assert(
    fc.asyncProperty(initialItems, fc.array(operation, { minLength: 1, maxLength: 12 }), async (items, operations) => {
      const memory = createInMemoryTable();
      const dynamo = createDynamoTable(createFakeDynamoDb());
      for (const item of items) for (const table of [memory, dynamo]) await table.write({ kind: 'put', item });
      for (const step of operations) {
        const before = await contents(memory);
        const expected = await outcome(dynamo, step);
        expect(await outcome(memory, step)).toEqual(expected);
        const after = await contents(memory);
        expect(after).toEqual(await contents(dynamo));
        if (!('result' in expected)) expect(after).toEqual(before);
        seen[Object.keys(expected)[0]] += 1;
      }
    }),
    { numRuns: 600, seed: 20261218 },
  );
  // The comparison is only worth something if every kind of outcome has been met, many times.
  for (const [kind, count] of Object.entries(seen)) expect(count, kind).toBeGreaterThan(50);
});
