import { BatchWriteCommand, DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createDocumentClient, createDynamoTable } from '../../src/index.js';
import { ConditionFailedError, WriteContentionError, allOf, anyOf, equals, isOneOf, itemExists, itemNotExists } from '../../src/table/actions.js';

/** The exact requests that go to DynamoDB, and what happens with its errors. */
describe('DynamoDB adapter', () => {
  const client = mockClient(DynamoDBDocumentClient);
  const sleep = vi.fn(async () => {});
  let table;

  beforeEach(() => {
    client.reset();
    sleep.mockClear();
    table = createDynamoTable({ documentClient: createDocumentClient({ region: 'test' }), tableName: 'seating', sleep, random: () => 0.5 });
  });
  afterEach(() => client.reset());

  const onlyInput = (Command) => {
    const calls = client.commandCalls(Command);
    expect(calls).toHaveLength(1);
    return calls[0].args[0].input;
  };
  const failWith = (name, extra = {}) => Object.assign(new Error(name), { name, ...extra });
  const cancelled = (...codes) => failWith('TransactionCanceledException', { CancellationReasons: codes.map((Code) => ({ Code })) });
  const key = { PK: 'EVENT#1', SK: 'GUEST#1' };

  test('needs a table name', () => {
    expect(() => createDynamoTable({ documentClient: {}, tableName: '' })).toThrow(/table name/);
  });

  describe('requests', () => {
    test('get reads strongly consistently', async () => {
      client.on(GetCommand).resolves({ Item: { ...key, n: 1 } });
      expect(await table.get(key)).toEqual({ ...key, n: 1 });
      expect(onlyInput(GetCommand)).toEqual({ TableName: 'seating', Key: key, ConsistentRead: true });
      client.on(GetCommand).resolves({});
      expect(await table.get(key)).toBeNull();
    });

    test('query reads one partition strongly consistently, with every attribute name behind a placeholder', async () => {
      const lastKey = { PK: 'EVENT#1', SK: 'HISTORY#2' };
      client.on(QueryCommand).resolves({ Items: [key], LastEvaluatedKey: lastKey });
      expect(await table.query({ pk: 'EVENT#1', skPrefix: 'HISTORY#', descending: true, limit: 20, startKey: key })).toEqual({ items: [key], lastKey });
      expect(onlyInput(QueryCommand)).toEqual({
        TableName: 'seating',
        ConsistentRead: true,
        KeyConditionExpression: '#n0 = :v0 AND begins_with(#n1, :v1)',
        ExpressionAttributeNames: { '#n0': 'PK', '#n1': 'SK' },
        ExpressionAttributeValues: { ':v0': 'EVENT#1', ':v1': 'HISTORY#' },
        ScanIndexForward: false,
        Limit: 20,
        ExclusiveStartKey: key,
      });
    });

    test('a query on the index asks for no strong consistency, which an index cannot give', async () => {
      client.on(QueryCommand).resolves({});
      expect(await table.query({ index: 'GSI1', pk: 'OWNER#1' })).toEqual({ items: [], lastKey: null });
      expect(onlyInput(QueryCommand)).toEqual({
        TableName: 'seating',
        IndexName: 'GSI1',
        KeyConditionExpression: '#n0 = :v0',
        ExpressionAttributeNames: { '#n0': 'GSI1PK' },
        ExpressionAttributeValues: { ':v0': 'OWNER#1' },
        ScanIndexForward: true,
      });
    });

    test('keys-only and count queries do not transfer items', async () => {
      client.on(QueryCommand).resolves({ Count: 12 });
      await table.query({ pk: 'EVENT#1', keysOnly: true });
      expect(onlyInput(QueryCommand)).toMatchObject({ ProjectionExpression: '#n0, #n1', ExpressionAttributeNames: { '#n0': 'PK', '#n1': 'SK' } });
      client.resetHistory();
      expect(await table.count({ pk: 'EVENT#1' })).toEqual({ count: 12, lastKey: null });
      expect(onlyInput(QueryCommand)).toMatchObject({ Select: 'COUNT', ConsistentRead: true });
    });

    test('put and delete carry their condition', async () => {
      await table.write({ kind: 'put', item: { ...key, name: 'x' }, condition: itemNotExists() });
      expect(onlyInput(PutCommand)).toEqual({
        TableName: 'seating',
        Item: { ...key, name: 'x' },
        ConditionExpression: 'attribute_not_exists(#n0)',
        ExpressionAttributeNames: { '#n0': 'PK' },
      });
      await table.write({ kind: 'delete', key, condition: equals('version', 3) });
      expect(onlyInput(DeleteCommand)).toEqual({
        TableName: 'seating',
        Key: key,
        ConditionExpression: '#n0 = :v0',
        ExpressionAttributeNames: { '#n0': 'version' },
        ExpressionAttributeValues: { ':v0': 3 },
      });
    });

    test('a write without a condition sends no empty expression maps', async () => {
      await table.write({ kind: 'put', item: key });
      expect(onlyInput(PutCommand)).toEqual({ TableName: 'seating', Item: key });
    });

    test('an update counts with SET, so that a missing counter is an error instead of a new one', async () => {
      client.on(UpdateCommand).resolves({ Attributes: { ...key, version: 4 } });
      const result = await table.write({
        kind: 'update',
        key,
        set: { status: 'DELETING' },
        add: { version: 1 },
        remove: ['GSI1PK', 'GSI1SK'],
        condition: allOf(isOneOf('status', ['ACTIVE', 'DELETING']), anyOf(itemExists(), equals('version', 3))),
      });
      expect(result).toEqual({ ...key, version: 4 });
      expect(onlyInput(UpdateCommand)).toEqual({
        TableName: 'seating',
        Key: key,
        UpdateExpression: 'SET #n0 = :v0, #n1 = #n1 + :v1 REMOVE #n2, #n3',
        ConditionExpression: '(#n0 IN (:v2, :v3)) AND ((attribute_exists(#n4)) OR (#n1 = :v4))',
        ExpressionAttributeNames: { '#n0': 'status', '#n1': 'version', '#n2': 'GSI1PK', '#n3': 'GSI1SK', '#n4': 'PK' },
        ExpressionAttributeValues: { ':v0': 'DELETING', ':v1': 1, ':v2': 'ACTIVE', ':v3': 'DELETING', ':v4': 3 },
        ReturnValues: 'ALL_NEW',
      });
    });

    test('a transaction sends every action in order, each with its own placeholders', async () => {
      await table.transact([
        { kind: 'update', key, add: { dataVersion: 1 }, condition: equals('status', 'ACTIVE') },
        { kind: 'put', item: { PK: 'P', SK: '1' } },
        { kind: 'delete', key: { PK: 'P', SK: '2' } },
        { kind: 'check', key: { PK: 'P', SK: '3' }, condition: itemExists() },
      ]);
      expect(onlyInput(TransactWriteCommand)).toEqual({
        TransactItems: [
          {
            Update: {
              TableName: 'seating',
              Key: key,
              UpdateExpression: 'SET #n0 = #n0 + :v0',
              ConditionExpression: '#n1 = :v1',
              ExpressionAttributeNames: { '#n0': 'dataVersion', '#n1': 'status' },
              ExpressionAttributeValues: { ':v0': 1, ':v1': 'ACTIVE' },
            },
          },
          { Put: { TableName: 'seating', Item: { PK: 'P', SK: '1' } } },
          { Delete: { TableName: 'seating', Key: { PK: 'P', SK: '2' } } },
          { ConditionCheck: { TableName: 'seating', Key: { PK: 'P', SK: '3' }, ConditionExpression: 'attribute_exists(#n0)', ExpressionAttributeNames: { '#n0': 'PK' } } },
        ],
      });
    });

    test('a batch returns the requests that DynamoDB did not process', async () => {
      const requests = [{ put: { PK: 'P', SK: '1', n: 1 } }, { delete: { PK: 'P', SK: '2' } }, { put: { PK: 'P', SK: '3' } }, { delete: { PK: 'P', SK: '4' } }];
      client.on(BatchWriteCommand).resolves({
        UnprocessedItems: { seating: [{ PutRequest: { Item: { PK: 'P', SK: '3' } } }, { DeleteRequest: { Key: { PK: 'P', SK: '2' } } }] },
      });
      expect(await table.batchWrite(requests)).toEqual({ unprocessed: [requests[1], requests[2]] });
      expect(onlyInput(BatchWriteCommand)).toEqual({
        RequestItems: {
          seating: [
            { PutRequest: { Item: { PK: 'P', SK: '1', n: 1 } } },
            { DeleteRequest: { Key: { PK: 'P', SK: '2' } } },
            { PutRequest: { Item: { PK: 'P', SK: '3' } } },
            { DeleteRequest: { Key: { PK: 'P', SK: '4' } } },
          ],
        },
      });
      client.on(BatchWriteCommand).resolves({});
      expect(await table.batchWrite(requests)).toEqual({ unprocessed: [] });
    });

    test.each([
      ['an update without a condition', { kind: 'update', key, set: { a: 1 } }],
      ['an update that changes nothing', { kind: 'update', key, condition: itemExists() }],
      ['an attribute that is changed twice', { kind: 'update', key, set: { a: 1 }, remove: ['a'], condition: itemExists() }],
      ['a change of a key', { kind: 'update', key, set: { PK: 'x' }, condition: itemExists() }],
      ['an undefined value', { kind: 'update', key, set: { a: undefined }, condition: itemExists() }],
      ['a missing sort key', { kind: 'put', item: { PK: 'x' } }],
      ['a check on its own', { kind: 'check', key, condition: itemExists() }],
    ])('refuses %s before anything is sent', async (_, action) => {
      await expect(table.write(action)).rejects.toMatchObject({ code: 'INTERNAL_INVARIANT_ERROR' });
      expect(client.calls()).toHaveLength(0);
    });

    test('conditions compare plain values only, because objects would compare differently in the two tables', () => {
      expect(() => equals('details', { a: 1 })).toThrow(/plain values/);
      expect(() => isOneOf('details', ['x', []])).toThrow(/plain values/);
    });
  });

  describe('errors', () => {
    const write = () => table.write({ kind: 'update', key, set: { n: 1 }, condition: itemExists() });
    const transact = () => table.transact([{ kind: 'check', key, condition: itemExists() }, { kind: 'put', item: { PK: 'P', SK: '1' } }, { kind: 'put', item: { PK: 'P', SK: '2' } }]);

    test('a failed condition names the action it belongs to', async () => {
      client.on(UpdateCommand).rejects(failWith('ConditionalCheckFailedException'));
      await expect(write()).rejects.toMatchObject({ name: 'ConditionFailedError', failedIndexes: [0] });
      client.on(TransactWriteCommand).rejects(cancelled('None', 'ConditionalCheckFailed', 'ConditionalCheckFailed'));
      await expect(transact()).rejects.toMatchObject({ failedIndexes: [1, 2] });
      client.on(TransactWriteCommand).rejects(cancelled('TransactionConflict', 'ConditionalCheckFailed', 'None'));
      await expect(transact()).rejects.toBeInstanceOf(ConditionFailedError);
      expect(sleep).not.toHaveBeenCalled();
    });

    test('a collision with another transaction is tried again, because nothing has been written', async () => {
      client
        .on(TransactWriteCommand)
        .rejectsOnce(cancelled('TransactionConflict', 'None', 'None'))
        .rejectsOnce(cancelled('None', 'ThrottlingError', 'TransactionConflict'))
        .resolves({});
      await transact();
      expect(client.commandCalls(TransactWriteCommand)).toHaveLength(3);
      expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([25, 50]);

      client.on(UpdateCommand).rejectsOnce(failWith('TransactionConflictException')).resolves({ Attributes: key });
      expect(await write()).toEqual(key);
    });

    test('a collision that does not end is reported as contention', async () => {
      client.on(TransactWriteCommand).rejects(cancelled('TransactionConflict', 'None', 'None'));
      await expect(transact()).rejects.toBeInstanceOf(WriteContentionError);
      expect(client.commandCalls(TransactWriteCommand)).toHaveLength(5);
    });

    test.each([
      ['an invalid request inside a transaction', cancelled('ValidationError', 'None', 'None')],
      ['a collision together with an invalid request', cancelled('TransactionConflict', 'ValidationError', 'None')],
      ['throttling that outlasted the retries of the SDK', failWith('ProvisionedThroughputExceededException')],
      ['a network failure', failWith('TimeoutError')],
    ])('%s is passed on and not repeated', async (_, error) => {
      client.on(TransactWriteCommand).rejects(error);
      await expect(transact()).rejects.toBe(error);
      expect(client.commandCalls(TransactWriteCommand)).toHaveLength(1);
    });
  });
});
