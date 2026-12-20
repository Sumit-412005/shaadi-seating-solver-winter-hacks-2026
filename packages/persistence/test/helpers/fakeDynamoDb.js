import { createDocumentClient } from '../../src/dynamoClient.js';

/**
 * A test double for the DynamoDB endpoint, written from the API documentation. **It is not DynamoDB.**
 *
 * It sits behind the real AWS SDK client, at the HTTP boundary: requests arrive as the JSON that would go
 * over the network, and answers and errors go back the same way. So it checks what mocked calls cannot:
 * marshalling, expressions, placeholders, paging and error decoding. It shares no code with the adapter,
 * and it rejects what DynamoDB documents as invalid (unused placeholders, duplicate keys, limits, …).
 *
 * Only the operations and expressions that the adapter needs are supported; anything else is an error.
 */

const JSON_TYPE = 'application/x-amz-json-1.0';
const KEY_NAMES = ['PK', 'SK'];
const INDEX_KEY_NAMES = ['GSI1PK', 'GSI1SK'];
const MAX_ITEM_BYTES = 400 * 1024;

/** An error answer. `type` is the exception name the SDK reports. */
class Fault extends Error {
  constructor(type, message, extra = {}) {
    super(message);
    this.type = type;
    this.extra = extra;
  }
}
const invalid = (message) => new Fault('ValidationException', message);

const keyId = ({ PK, SK }) => JSON.stringify([PK.S, SK.S]);
const keyOfItem = (item) => ({ PK: item.PK, SK: item.SK });
const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function assertKey(key, names = KEY_NAMES) {
  if (!key || Object.keys(key).length !== names.length || names.some((name) => !key[name]?.S)) {
    throw invalid('The provided key element does not match the schema');
  }
}

function assertItem(item) {
  assertKey({ PK: item.PK, SK: item.SK });
  for (const name of INDEX_KEY_NAMES) {
    if (name in item && !item[name].S) throw invalid(`Type mismatch for Index Key ${name}`);
  }
  if (Buffer.byteLength(JSON.stringify(item)) > MAX_ITEM_BYTES) throw invalid('Item size has exceeded the maximum allowed size');
}

/** Resolves placeholders and remembers which ones were used: unused ones are an error. */
class Scope {
  constructor({ ExpressionAttributeNames: names, ExpressionAttributeValues: values }) {
    if (names && Object.keys(names).length === 0) throw invalid('ExpressionAttributeNames must not be empty');
    if (values && Object.keys(values).length === 0) throw invalid('ExpressionAttributeValues must not be empty');
    this.names = names ?? {};
    this.values = values ?? {};
    this.used = new Set();
  }

  name(token) {
    // Real DynamoDB also accepts plain names, unless they are reserved. Here they are always an error,
    // because `status`, `name`, `zone`, `type` and many others of ours are reserved.
    if (!token.startsWith('#') || !(token in this.names)) throw invalid(`An expression attribute name used in the document path is not defined; attribute name: ${token}`);
    this.used.add(token);
    return this.names[token];
  }

  value(token) {
    if (!token.startsWith(':') || !(token in this.values)) throw invalid(`An expression attribute value used in expression is not defined; attribute value: ${token}`);
    this.used.add(token);
    return this.values[token];
  }

  finish() {
    const unused = [...Object.keys(this.names), ...Object.keys(this.values)].filter((token) => !this.used.has(token));
    if (unused.length > 0) throw invalid(`Value provided in ExpressionAttributeNames or ExpressionAttributeValues unused in expressions: keys: {${unused.join(', ')}}`);
  }
}

const tokenize = (text) => {
  const tokens = text.match(/[#:]?[A-Za-z_]\w*|[(),=+]|\S/g) ?? [];
  return { tokens, position: 0, peek() { return this.tokens[this.position]; }, next() { return this.tokens[this.position++]; } };
};

function expect(stream, token) {
  const actual = stream.next();
  if (actual !== token) throw invalid(`Syntax error; token: "${actual}", expected: "${token}"`);
}

/** Condition grammar: `or := and (OR and)*`, `and := term (AND term)*`, `term := ( or ) | function | a = b | a IN (…)`. */
function parseCondition(text, scope) {
  const stream = tokenize(text);
  const chain = (operator, parseTerm, combine) => {
    const terms = [parseTerm()];
    while (stream.peek() === operator) {
      stream.next();
      terms.push(parseTerm());
    }
    return terms.length === 1 ? terms[0] : combine(terms);
  };
  const term = () => {
    if (stream.peek() === '(') {
      stream.next();
      const inner = or();
      expect(stream, ')');
      return inner;
    }
    const first = stream.next();
    if (['attribute_exists', 'attribute_not_exists', 'begins_with'].includes(first)) {
      expect(stream, '(');
      const name = scope.name(stream.next());
      if (first === 'begins_with') {
        expect(stream, ',');
        const prefix = scope.value(stream.next());
        expect(stream, ')');
        return Object.assign((item) => item[name]?.S?.startsWith(prefix.S) ?? false, { key: { name, operator: 'begins_with', value: prefix } });
      }
      expect(stream, ')');
      return (item) => (name in item) === (first === 'attribute_exists');
    }
    const name = scope.name(first);
    const operator = stream.next();
    if (operator === '=') {
      const value = scope.value(stream.next());
      return Object.assign((item) => name in item && sameValue(item[name], value), { key: { name, operator: '=', value } });
    }
    if (operator !== 'IN') throw invalid(`Syntax error; token: "${operator}"`);
    expect(stream, '(');
    const values = [scope.value(stream.next())];
    while (stream.peek() === ',') {
      stream.next();
      values.push(scope.value(stream.next()));
    }
    expect(stream, ')');
    return (item) => name in item && values.some((value) => sameValue(item[name], value));
  };
  const and = () => chain('AND', term, (terms) => Object.assign((item) => terms.every((t) => t(item)), { keys: terms.map((t) => t.key) }));
  const or = () => chain('OR', and, (terms) => (item) => terms.some((t) => t(item)));
  const result = or();
  if (stream.peek() !== undefined) throw invalid(`Syntax error; token: "${stream.peek()}"`);
  return result;
}

/** Update grammar: `SET a = :v | a = a + :v, …` and `REMOVE a, …`. */
function parseUpdate(text, scope) {
  const stream = tokenize(text);
  const targets = new Set();
  const target = () => {
    const name = scope.name(stream.next());
    if (KEY_NAMES.includes(name)) throw invalid(`Cannot update attribute ${name}. This attribute is part of the key`);
    if (targets.has(name)) throw invalid('Two document paths overlap with each other');
    targets.add(name);
    return name;
  };
  const changes = [];
  const clauses = new Set();
  while (stream.peek() !== undefined) {
    const clause = stream.next();
    if (!['SET', 'REMOVE'].includes(clause) || clauses.has(clause)) throw invalid(`Syntax error; token: "${clause}"`);
    clauses.add(clause);
    do {
      if (stream.peek() === ',') stream.next();
      const name = target();
      if (clause === 'REMOVE') {
        changes.push((_old, item) => delete item[name]);
        continue;
      }
      expect(stream, '=');
      if (stream.peek().startsWith(':')) {
        const value = scope.value(stream.next());
        changes.push((_old, item) => (item[name] = value));
        continue;
      }
      const source = scope.name(stream.next());
      expect(stream, '+');
      const delta = scope.value(stream.next());
      changes.push((old, item) => {
        if (!(source in old)) throw invalid('The provided expression refers to an attribute that does not exist in the item');
        if (!old[source].N || !delta.N) throw invalid('An operand in the update expression has an incorrect data type');
        item[name] = { N: String(Number(old[source].N) + Number(delta.N)) };
      });
    } while (stream.peek() === ',');
  }
  return changes;
}

/**
 * @param {{ tableName?: string, maxPageItems?: number }} [options]
 * @returns {{ documentClient: import('@aws-sdk/lib-dynamodb').DynamoDBDocumentClient, requests: Array<{ operation: string, input: object }>, size: () => number }}
 */
export function createFakeDynamoDb({ tableName = 'test-table', maxPageItems = 1000 } = {}) {
  /** @type {Map<string, object>} */
  let items = new Map();
  const requests = [];

  const assertTable = ({ TableName }) => {
    if (TableName !== tableName) throw new Fault('ResourceNotFoundException', 'Requested resource not found');
  };

  /** Prepare one write: returns whether its condition holds, and how to apply it to a copy of the data. */
  function prepareWrite(kind, input) {
    assertTable(input);
    const scope = new Scope(input);
    const key = kind === 'Put' ? keyOfItem(input.Item) : input.Key;
    if (kind === 'Put') assertItem(input.Item);
    assertKey(key);
    const condition = input.ConditionExpression === undefined ? () => true : parseCondition(input.ConditionExpression, scope);
    if (kind === 'ConditionCheck' && input.ConditionExpression === undefined) throw invalid('ConditionExpression is required');
    const changes = kind === 'Update' ? parseUpdate(input.UpdateExpression, scope) : [];
    scope.finish();
    const id = keyId(key);
    return {
      id,
      holds: () => condition(items.get(id) ?? {}),
      apply(target) {
        if (kind === 'Put') target.set(id, input.Item);
        if (kind === 'Delete') target.delete(id);
        if (kind === 'Update') {
          const old = target.get(id) ?? { ...key };
          const next = { ...old };
          for (const change of changes) change(old, next);
          assertItem(next);
          target.set(id, next);
        }
      },
    };
  }

  function writeOne(kind, input) {
    const write = prepareWrite(kind, input);
    if (!write.holds()) throw new Fault('ConditionalCheckFailedException', 'The conditional request failed');
    const next = new Map(items);
    write.apply(next);
    items = next;
    return input.ReturnValues === 'ALL_NEW' ? { Attributes: items.get(write.id) } : {};
  }

  function runQuery(input) {
    assertTable(input);
    const onIndex = input.IndexName !== undefined;
    if (onIndex && input.IndexName !== 'GSI1') throw invalid('The table does not have the specified index');
    if (onIndex && input.ConsistentRead) throw invalid('Consistent reads are not supported on global secondary indexes');
    if (input.Limit !== undefined && !(input.Limit >= 1)) throw invalid('Limit must be greater than or equal to 1');
    const [pkName, skName] = onIndex ? INDEX_KEY_NAMES : KEY_NAMES;
    const scope = new Scope(input);
    const matches = parseCondition(input.KeyConditionExpression, scope);
    const [pk, sk] = matches.keys ?? [matches.key];
    if (pk.name !== pkName || pk.operator !== '=' || (sk && sk.name !== skName)) throw invalid('Query condition missed key schema element');
    const projected = input.ProjectionExpression?.split(',').map((token) => scope.name(token.trim()));
    scope.finish();
    if (input.ExclusiveStartKey) {
      assertKey(input.ExclusiveStartKey, onIndex ? [...KEY_NAMES, ...INDEX_KEY_NAMES] : KEY_NAMES);
      if (input.ExclusiveStartKey[pkName].S !== pk.value.S) throw invalid('The provided starting key is outside query boundaries based on provided conditions');
    }
    const direction = input.ScanIndexForward === false ? -1 : 1;
    const compare = (a, b) => (a === b ? 0 : a < b ? -direction : direction);
    const found = [...items.values()]
      .filter((item) => item[pkName] && item[skName] && matches(item))
      .filter((item) => !input.ExclusiveStartKey || compare(item[skName].S, input.ExclusiveStartKey[skName].S) > 0)
      .sort((a, b) => compare(a[skName].S, b[skName].S))
      .slice(0, Math.min(input.Limit ?? Infinity, maxPageItems));
    const last = found.length === Math.min(input.Limit ?? Infinity, maxPageItems) ? found.at(-1) : undefined;
    const LastEvaluatedKey = last && Object.fromEntries((onIndex ? [...KEY_NAMES, ...INDEX_KEY_NAMES] : KEY_NAMES).map((name) => [name, last[name]]));
    const project = (item) => (projected ? Object.fromEntries(projected.filter((name) => name in item).map((name) => [name, item[name]])) : item);
    return {
      Count: found.length,
      ScannedCount: found.length,
      ...(input.Select === 'COUNT' ? {} : { Items: found.map(project) }),
      ...(LastEvaluatedKey ? { LastEvaluatedKey } : {}),
    };
  }

  const operations = {
    GetItem(input) {
      assertTable(input);
      assertKey(input.Key);
      const Item = items.get(keyId(input.Key));
      return Item ? { Item } : {};
    },
    PutItem: (input) => writeOne('Put', input),
    UpdateItem: (input) => writeOne('Update', input),
    DeleteItem: (input) => writeOne('Delete', input),
    Query: runQuery,
    TransactWriteItems({ TransactItems, ClientRequestToken }) {
      if (!ClientRequestToken) throw invalid('The SDK is expected to send an idempotency token');
      if (TransactItems.length < 1 || TransactItems.length > 100) throw invalid('Member must have length less than or equal to 100');
      const writes = TransactItems.map((member) => {
        const [[kind, input], ...more] = Object.entries(member);
        if (more.length > 0) throw invalid('TransactItems can only contain one of Check, Put, Update or Delete');
        return prepareWrite(kind, input);
      });
      if (new Set(writes.map((write) => write.id)).size !== writes.length) throw invalid('Transaction request cannot include multiple operations on one item');
      const reasons = writes.map((write) => (write.holds() ? { Code: 'None' } : { Code: 'ConditionalCheckFailed', Message: 'The conditional request failed' }));
      if (reasons.some((reason) => reason.Code !== 'None')) {
        throw new Fault('TransactionCanceledException', `Transaction cancelled, please refer cancellation reasons for specific reasons [${reasons.map((r) => r.Code).join(', ')}]`, { CancellationReasons: reasons });
      }
      const next = new Map(items);
      for (const write of writes) write.apply(next);
      items = next;
      return {};
    },
    BatchWriteItem({ RequestItems }) {
      const [[name, batch], ...more] = Object.entries(RequestItems);
      if (more.length > 0) throw invalid('Only one table is expected');
      assertTable({ TableName: name });
      if (batch.length < 1 || batch.length > 25) throw invalid('Member must have length less than or equal to 25');
      const ids = batch.map((request) => keyId(request.PutRequest ? keyOfItem(request.PutRequest.Item) : request.DeleteRequest.Key));
      if (new Set(ids).size !== ids.length) throw invalid('Provided list of item keys contains duplicates');
      batch.forEach((request) => request.PutRequest && assertItem(request.PutRequest.Item));
      const next = new Map(items);
      batch.forEach((request, i) => (request.PutRequest ? next.set(ids[i], request.PutRequest.Item) : next.delete(ids[i])));
      items = next;
      return { UnprocessedItems: {} };
    },
  };

  const answer = (statusCode, body) => ({
    response: { statusCode, headers: { 'content-type': JSON_TYPE }, body: new Response(JSON.stringify(body)).body },
  });

  const documentClient = createDocumentClient({
    region: 'local-test',
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    requestHandler: {
      async handle(request) {
        const operation = request.headers['x-amz-target'].split('.')[1];
        const input = JSON.parse(new TextDecoder().decode(request.body));
        requests.push({ operation, input });
        try {
          if (!operations[operation]) throw new Fault('UnknownOperationException', operation);
          return answer(200, operations[operation](input));
        } catch (error) {
          if (!(error instanceof Fault)) throw error;
          return answer(400, { __type: `com.amazonaws.dynamodb.v20120810#${error.type}`, message: error.message, Message: error.message, ...error.extra });
        }
      },
    },
  });

  return { documentClient, tableName, requests, size: () => items.size };
}
