import { CreateTableCommand, DeleteTableCommand, waitUntilTableExists } from '@aws-sdk/client-dynamodb';
import { afterAll, describe } from 'vitest';
import { createDocumentClient, createDynamoTable } from '../../src/index.js';
import { defineEventContract } from '../contract/eventContract.js';
import { definePlanContract } from '../contract/planContract.js';
import { defineSeatingInputContract } from '../contract/seatingInputContract.js';
import { defineTableContract } from '../contract/tableContract.js';
import { intercept } from '../helpers/fixtures.js';
import { TABLE_DEFINITION } from '../helpers/tableDefinition.js';

/*
 * The repository contract against DynamoDB Local. It is not part of `npm test`: it needs a running
 * DynamoDB Local and DYNAMODB_LOCAL_ENDPOINT (see the API testing instructions in PROJECT_CONTEXT.md).
 * It creates and deletes tables, so it only accepts an endpoint on this computer.
 */

const endpoint = process.env.DYNAMODB_LOCAL_ENDPOINT;
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(endpoint).hostname)) {
  throw new Error('DYNAMODB_LOCAL_ENDPOINT must point to this computer.');
}

const documentClient = createDocumentClient({ endpoint, region: 'local', credentials: { accessKeyId: 'local', secretAccessKey: 'local' } });
const created = [];

async function createPhysicalTable(TableName) {
  await documentClient.send(new CreateTableCommand({ TableName, ...TABLE_DEFINITION }));
  await waitUntilTableExists({ client: documentClient, maxWaitTime: 30 }, { TableName });
}

/** A table of its own for every test, created before its first use. */
function createTable({ maxPageItems = 1000 } = {}) {
  const tableName = `contract-${process.pid}-${created.length + 1}`;
  created.push(tableName);
  let ready;
  const client = {
    async send(command) {
      await (ready ??= createPhysicalTable(tableName));
      return documentClient.send(command);
    },
  };
  const smallPages = (read, query) => read({ ...query, limit: Math.min(query.limit ?? maxPageItems, maxPageItems) });
  return intercept(createDynamoTable({ documentClient: client, tableName }), { query: smallPages, count: smallPages });
}

afterAll(async () => {
  for (const TableName of created) {
    await documentClient.send(new DeleteTableCommand({ TableName })).catch((error) => {
      if (error.name !== 'ResourceNotFoundException') throw error;
    });
  }
});

describe('DynamoDB Local', () => {
  describe('table', () => defineTableContract(createTable));
  describe('events', () => defineEventContract(createTable));
  describe('seating input', () => defineSeatingInputContract(createTable));
  describe('plans', () => definePlanContract(createTable));
});
