import { describe, expect, test } from 'vitest';
import { createDocumentClient, createDynamoTable, createRepositories, writeInBatches } from '../../src/index.js';
import { equals, itemNotExists } from '../../src/table/actions.js';
import { defineEventContract } from '../contract/eventContract.js';
import { definePlanContract } from '../contract/planContract.js';
import { defineSeatingInputContract } from '../contract/seatingInputContract.js';
import { defineTableContract } from '../contract/tableContract.js';
import { T1, anEvent, EVENT_ID, storeDraft } from '../helpers/fixtures.js';
import { createTablePart } from '../helpers/sharedTable.js';

/*
 * The repository contract against DynamoDB in AWS. It is not part of `npm test`. `npm run test:dynamodb-aws`
 * creates a temporary table, runs this file and deletes the table again. The name is checked here too, so
 * that the tests can never write into the table of the application.
 */
const tableName = process.env.DYNAMODB_AWS_TEST_TABLE;
if (!/^shaadi-contract-test-[a-z0-9-]+$/.test(tableName)) throw new Error('Start these tests with "npm run test:dynamodb-aws".');

const documentClient = createDocumentClient({ region: process.env.DYNAMODB_AWS_TEST_REGION });
const shared = createDynamoTable({ documentClient, tableName });
let parts = 0;
const createTable = (options) => createTablePart(shared, `t${++parts}|`, options);

describe('DynamoDB in AWS', () => {
  describe('table', () => defineTableContract(createTable));
  describe('events', () => defineEventContract(createTable));
  describe('seating input', () => defineSeatingInputContract(createTable));
  describe('plans', () => definePlanContract(createTable));

  describe('limits and concurrency', () => {
    test('a query ends its page at 1 MB, and the next pages have the rest', async () => {
      const table = createTable();
      const text = 'x'.repeat(300 * 1024);
      for (let i = 0; i < 5; i++) await table.write({ kind: 'put', item: { PK: 'A', SK: `${i}`, text } });
      const pages = [];
      let startKey = null;
      do {
        const page = await table.query({ pk: 'A', startKey });
        pages.push(page.items.map((item) => item.SK));
        startKey = page.lastKey;
      } while (startKey);
      expect(pages.length).toBeGreaterThan(1);
      expect(pages.flat()).toEqual(['0', '1', '2', '3', '4']);
    });

    test('a transaction may have 100 actions, and one failed condition cancels all of them', async () => {
      const table = createTable();
      const puts = (from) => Array.from({ length: 100 }, (_, i) => ({ kind: 'put', item: { PK: 'A', SK: String(from + i).padStart(3, '0') }, condition: itemNotExists() }));
      await table.transact(puts(0));
      expect((await table.count({ pk: 'A' })).count).toBe(100);
      await expect(table.transact(puts(99))).rejects.toMatchObject({ name: 'ConditionFailedError', failedIndexes: [0] });
      expect((await table.count({ pk: 'A' })).count).toBe(100);
    });

    test('of ten simultaneous changes to one version, exactly one is stored', async () => {
      const table = createTable();
      await table.write({ kind: 'put', item: { PK: 'A', SK: '1', version: 1 } });
      const change = (n) => table.transact([
        { kind: 'update', key: { PK: 'A', SK: '1' }, set: { winner: n }, add: { version: 1 }, condition: equals('version', 1) },
        { kind: 'put', item: { PK: 'B', SK: `${n}` } },
      ]);
      const results = await Promise.allSettled(Array.from({ length: 10 }, (_, n) => change(n)));
      const winners = results.flatMap(({ status }, n) => (status === 'fulfilled' ? [n] : []));
      expect(winners).toHaveLength(1);
      for (const { reason } of results.filter((r) => r.status === 'rejected')) expect(['ConditionFailedError', 'WriteContentionError']).toContain(reason.name);
      expect(await table.get({ PK: 'A', SK: '1' })).toMatchObject({ version: 2, winner: winners[0] });
      expect((await table.query({ pk: 'B' })).items.map((item) => item.SK)).toEqual([`${winners[0]}`]);
    });

    test('a plan with 400 seats is stored, read back and verified', async () => {
      const repositories = createRepositories({ table: createTable() });
      await repositories.events.create(anEvent());
      const draft = await storeDraft(repositories, 1, { assignments: 400 });
      expect(draft).toMatchObject({ status: 'DRAFT', updatedAt: T1 });
      const stored = await repositories.plans.getAssignments(draft.id);
      expect(stored).toHaveLength(400);
      expect(new Set(stored.map((a) => a.guestId)).size).toBe(400);
      expect((await repositories.events.get(EVENT_ID)).id).toBe(EVENT_ID);
    });

    test('requests that DynamoDB leaves unprocessed are sent again until all are stored', async () => {
      const table = createTable();
      let calls = 0;
      // DynamoDB cannot be told to leave requests unprocessed. So half of the first batch is held back here.
      const partial = {
        ...table,
        async batchWrite(requests) {
          calls += 1;
          if (calls > 1) return table.batchWrite(requests);
          const { unprocessed } = await table.batchWrite(requests.slice(0, 12));
          return { unprocessed: [...unprocessed, ...requests.slice(12)] };
        },
      };
      const requests = Array.from({ length: 60 }, (_, i) => ({ put: { PK: 'A', SK: String(i).padStart(2, '0') } }));
      expect(await writeInBatches(partial, requests)).toMatchObject({ written: 60, failedKeys: [] });
      expect((await table.count({ pk: 'A' })).count).toBe(60);
    });
  });
});
