import { describe } from 'vitest';
import { createDynamoTable } from '../../src/index.js';
import { createFakeDynamoDb } from '../helpers/fakeDynamoDb.js';
import { defineEventContract } from './eventContract.js';
import { definePlanContract } from './planContract.js';
import { defineSeatingInputContract } from './seatingInputContract.js';
import { defineTableContract } from './tableContract.js';

const createTable = (options) => createDynamoTable(createFakeDynamoDb(options));

/** The same contract as for the in-memory table. The endpoint is a test double, not DynamoDB. */
describe('DynamoDB adapter, real SDK client, fake endpoint', () => {
  describe('table', () => defineTableContract(createTable));
  describe('events', () => defineEventContract(createTable));
  describe('seating input', () => defineSeatingInputContract(createTable));
  describe('plans', () => definePlanContract(createTable));
});
