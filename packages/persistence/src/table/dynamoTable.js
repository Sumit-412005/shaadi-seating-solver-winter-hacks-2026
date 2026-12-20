import { BatchWriteCommand, DeleteCommand, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { InternalInvariantError } from '@shaadi/domain';
import { GSI1 } from '../keys.js';
import { ConditionFailedError, WriteContentionError, assertAction } from './actions.js';

/** Cancellation codes that mean "try again": nothing was written and no condition was wrong. */
const RETRYABLE_REASONS = new Set(['TransactionConflict', 'ThrottlingError', 'ProvisionedThroughputExceeded']);

/** Attempts of a write that collides with another transaction on the same item. */
const MAX_CONFLICT_ATTEMPTS = 5;

/**
 * Collects the placeholders of one request. Every attribute name goes through a placeholder, because many
 * of ours (`name`, `status`, `zone`, `type`, …) are reserved words in DynamoDB expressions.
 */
class Placeholders {
  constructor() {
    this.names = {};
    this.values = {};
    this.byName = new Map();
  }

  /** @param {string} attribute */
  name(attribute) {
    let placeholder = this.byName.get(attribute);
    if (!placeholder) {
      placeholder = `#n${this.byName.size}`;
      this.byName.set(attribute, placeholder);
      this.names[placeholder] = attribute;
    }
    return placeholder;
  }

  /** @param {unknown} value */
  value(value) {
    const placeholder = `:v${Object.keys(this.values).length}`;
    this.values[placeholder] = value;
    return placeholder;
  }

  /** @returns {object} Request fields; DynamoDB rejects empty maps, so they are left out. */
  fields() {
    return {
      ...(Object.keys(this.names).length > 0 ? { ExpressionAttributeNames: this.names } : {}),
      ...(Object.keys(this.values).length > 0 ? { ExpressionAttributeValues: this.values } : {}),
    };
  }
}

/**
 * @param {import('./actions.js').Condition} condition
 * @param {Placeholders} placeholders
 * @returns {string}
 */
function conditionExpression(condition, placeholders) {
  switch (condition.op) {
    case 'exists':
      return `attribute_exists(${placeholders.name('PK')})`;
    case 'notExists':
      return `attribute_not_exists(${placeholders.name('PK')})`;
    case 'equals':
      return `${placeholders.name(condition.name)} = ${placeholders.value(condition.value)}`;
    case 'oneOf':
      return `${placeholders.name(condition.name)} IN (${condition.values.map((v) => placeholders.value(v)).join(', ')})`;
    case 'and':
    case 'or':
      return condition.terms.map((term) => `(${conditionExpression(term, placeholders)})`).join(condition.op === 'and' ? ' AND ' : ' OR ');
    default:
      throw new InternalInvariantError(`Unknown condition "${condition.op}".`);
  }
}

/**
 * @param {import('./actions.js').WriteAction} action
 * @param {Placeholders} placeholders
 * @returns {string}
 */
function updateExpression({ set = {}, add = {}, remove = [] }, placeholders) {
  const assignments = [
    ...Object.entries(set).map(([name, value]) => `${placeholders.name(name)} = ${placeholders.value(value)}`),
    // `SET n = n + :d` instead of `ADD`: it fails for a missing counter instead of creating one.
    ...Object.entries(add).map(([name, delta]) => `${placeholders.name(name)} = ${placeholders.name(name)} + ${placeholders.value(delta)}`),
  ];
  return [
    ...(assignments.length > 0 ? [`SET ${assignments.join(', ')}`] : []),
    ...(remove.length > 0 ? [`REMOVE ${remove.map((name) => placeholders.name(name)).join(', ')}`] : []),
  ].join(' ');
}

/**
 * Request parameters of one write, without the table name.
 * @param {import('./actions.js').WriteAction} action
 * @returns {object}
 */
function writeParameters(action) {
  assertAction(action);
  const placeholders = new Placeholders();
  const target = action.kind === 'put' ? { Item: action.item } : { Key: action.key };
  const update = action.kind === 'update' ? { UpdateExpression: updateExpression(action, placeholders) } : {};
  const condition = action.condition ? { ConditionExpression: conditionExpression(action.condition, placeholders) } : {};
  return { ...target, ...update, ...condition, ...placeholders.fields() };
}

const TRANSACTION_MEMBER = { put: 'Put', update: 'Update', delete: 'Delete', check: 'ConditionCheck' };

/**
 * The DynamoDB adapter of the `TableGateway` port (`ARCHITECTURE.md` §5). It owns every DynamoDB detail:
 * expressions, consistency flags, error names and collisions between transactions. It creates no table:
 * the table itself is in `infra/template.yaml`.
 *
 * @param {{
 *   documentClient: import('@aws-sdk/lib-dynamodb').DynamoDBDocumentClient,
 *   tableName: string,
 *   sleep?: (ms: number) => Promise<void>,
 *   random?: () => number
 * }} config
 * @returns {import('./actions.js').TableGateway}
 */
export function createDynamoTable({ documentClient, tableName, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), random = Math.random }) {
  if (!tableName) throw new InternalInvariantError('createDynamoTable requires a table name.');
  const TableName = tableName;

  /**
   * All writes to an event touch the same event item, so two of them at the same moment collide. DynamoDB
   * then rejects one without writing anything; the SDK does not repeat it, so it is repeated here.
   */
  async function sendWrite(command) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await documentClient.send(command());
      } catch (error) {
        if (error.name === 'ConditionalCheckFailedException') throw new ConditionFailedError([0]);
        const reasons = (error.CancellationReasons ?? []).map((reason) => reason.Code);
        const failedIndexes = reasons.flatMap((code, i) => (code === 'ConditionalCheckFailed' ? [i] : []));
        if (error.name === 'TransactionCanceledException' && failedIndexes.length > 0) throw new ConditionFailedError(failedIndexes);
        const collision =
          error.name === 'TransactionConflictException' ||
          (error.name === 'TransactionCanceledException' && reasons.some((code) => RETRYABLE_REASONS.has(code)) && reasons.every((code) => code === 'None' || RETRYABLE_REASONS.has(code)));
        if (!collision) throw error;
        if (attempt >= MAX_CONFLICT_ATTEMPTS) throw new WriteContentionError();
        await sleep(random() * 25 * 2 ** attempt);
      }
    }
  }

  /** @param {import('./actions.js').QueryInput} input */
  function queryParameters({ pk, skPrefix, index, descending = false, limit, startKey, keysOnly = false }) {
    const placeholders = new Placeholders();
    const [pkName, skName] = index === GSI1 ? ['GSI1PK', 'GSI1SK'] : ['PK', 'SK'];
    const conditions = [`${placeholders.name(pkName)} = ${placeholders.value(pk)}`];
    if (skPrefix) conditions.push(`begins_with(${placeholders.name(skName)}, ${placeholders.value(skPrefix)})`);
    const projection = keysOnly ? { ProjectionExpression: ['PK', 'SK'].map((name) => placeholders.name(name)).join(', ') } : {};
    return {
      TableName,
      ...(index ? { IndexName: index } : { ConsistentRead: true }),
      KeyConditionExpression: conditions.join(' AND '),
      ...projection,
      ...placeholders.fields(),
      ScanIndexForward: !descending,
      ...(limit === undefined ? {} : { Limit: limit }),
      ...(startKey ? { ExclusiveStartKey: startKey } : {}),
    };
  }

  return {
    async get(key) {
      const { Item } = await documentClient.send(new GetCommand({ TableName, Key: key, ConsistentRead: true }));
      return Item ?? null;
    },

    async query(input) {
      const { Items = [], LastEvaluatedKey } = await documentClient.send(new QueryCommand(queryParameters(input)));
      return { items: Items, lastKey: LastEvaluatedKey ?? null };
    },

    async count(input) {
      const { Count = 0, LastEvaluatedKey } = await documentClient.send(new QueryCommand({ ...queryParameters(input), Select: 'COUNT' }));
      return { count: Count, lastKey: LastEvaluatedKey ?? null };
    },

    async write(action) {
      const parameters = { TableName, ...writeParameters(action) };
      switch (action.kind) {
        case 'put':
          await sendWrite(() => new PutCommand(parameters));
          return null;
        case 'delete':
          await sendWrite(() => new DeleteCommand(parameters));
          return null;
        case 'update':
          return (await sendWrite(() => new UpdateCommand({ ...parameters, ReturnValues: 'ALL_NEW' }))).Attributes;
        default:
          throw new InternalInvariantError(`A single write cannot be a "${action.kind}".`);
      }
    },

    async transact(actions) {
      const TransactItems = actions.map((action) => ({ [TRANSACTION_MEMBER[action.kind]]: { TableName, ...writeParameters(action) } }));
      await sendWrite(() => new TransactWriteCommand({ TransactItems }));
    },

    async batchWrite(requests) {
      const { UnprocessedItems } = await documentClient.send(
        new BatchWriteCommand({
          RequestItems: {
            [TableName]: requests.map((request) => (request.put ? { PutRequest: { Item: request.put } } : { DeleteRequest: { Key: request.delete } })),
          },
        }),
      );
      const id = ({ PK, SK }) => `${PK} ${SK}`;
      const left = new Set((UnprocessedItems?.[TableName] ?? []).map((r) => id(r.PutRequest?.Item ?? r.DeleteRequest.Key)));
      return { unprocessed: requests.filter((request) => left.has(id(request.put ?? request.delete))) };
    },
  };
}