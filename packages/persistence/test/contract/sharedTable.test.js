import { describe, expect, test } from 'vitest';
import { createDynamoTable } from '../../src/index.js';
import { GSI1 } from '../../src/keys.js';
import { createFakeDynamoDb } from '../helpers/fakeDynamoDb.js';
import { intercept } from '../helpers/fixtures.js';
import { createTablePart } from '../helpers/sharedTable.js';
import { defineEventContract } from './eventContract.js';
import { definePlanContract } from './planContract.js';
import { defineSeatingInputContract } from './seatingInputContract.js';
import { defineTableContract } from './tableContract.js';

/*
 * `npm run test:dynamodb-aws` runs the contract in parts of one real table. These tests make sure that the
 * parts behave like tables, here on the fake endpoint, so that a failure in AWS is about DynamoDB.
 */
const shared = createDynamoTable(createFakeDynamoDb());
let parts = 0;
const createTable = (options) => createTablePart(shared, `t${++parts}|`, options);

describe('parts of one shared table', () => {
  describe('table', () => defineTableContract(createTable));
  describe('events', () => defineEventContract(createTable));
  describe('seating input', () => defineSeatingInputContract(createTable));
  describe('plans', () => definePlanContract(createTable));

  test('a query on the index waits until the index has the latest writes', async () => {
    let outdated = 3;
    const lagging = intercept(shared, { query: async (query, input) => (input.index && outdated-- > 0 ? { items: [], lastKey: null } : query(input)) });
    const waits = [];
    const part = createTablePart(lagging, 'lag|', { sleep: async (ms) => void waits.push(ms) });
    await part.write({ kind: 'put', item: { PK: 'A', SK: '1', GSI1PK: 'O', GSI1SK: 'E#1' } });
    expect((await part.query({ index: GSI1, pk: 'O' })).items).toEqual([{ PK: 'A', SK: '1', GSI1PK: 'O', GSI1SK: 'E#1' }]);
    expect(waits).toHaveLength(3);
  });
});
