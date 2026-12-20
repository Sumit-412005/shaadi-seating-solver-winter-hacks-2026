import { InternalInvariantError } from '@shaadi/domain';

/**
 * Storage-neutral description of reads, conditions and writes. Repositories speak only this vocabulary;
 * `dynamoTable.js` translates it into DynamoDB expressions and `inMemoryTable.js` evaluates it directly.
 * Both therefore run the same repositories, with the same conditions and transactions.
 *
 * @typedef {import('../keys.js').TableKey} TableKey
 *
 * @typedef {{ op: 'exists' } | { op: 'notExists' } | { op: 'equals', name: string, value: unknown }
 *   | { op: 'oneOf', name: string, values: Array<unknown> } | { op: 'and'|'or', terms: Array<Condition> }} Condition
 *
 * @typedef {Object} WriteAction
 * @property {'put'|'update'|'delete'|'check'} kind  `check` (a condition without a write) only exists in transactions.
 * @property {object} [item]                     `put`: the complete item.
 * @property {TableKey} [key]                    Every other kind.
 * @property {Record<string, unknown>} [set]     `update`: attributes to replace.
 * @property {Record<string, number>} [add]      `update`: counters to change; the attribute must exist.
 * @property {Array<string>} [remove]            `update`: attributes to drop.
 * @property {Condition} [condition]
 * @property {() => Error|Promise<Error>} [onConditionFailed]  Domain error to raise (see `commit`).
 *
 * @typedef {Object} QueryInput
 * @property {string} pk
 * @property {string} [skPrefix]
 * @property {'GSI1'} [index]          Queries the index instead of the table (always eventually consistent).
 * @property {boolean} [descending]
 * @property {number} [limit]          Maximum number of items on this page.
 * @property {object|null} [startKey]  Exclusive start key, as returned in `lastKey`.
 * @property {boolean} [keysOnly]      Return only `PK` and `SK`.
 *
 * The port that both tables implement:
 * @typedef {Object} TableGateway
 * @property {(key: TableKey) => Promise<object|null>} get        Strongly consistent.
 * @property {(query: QueryInput) => Promise<{ items: Array<object>, lastKey: object|null }>} query  One page, strongly consistent except on an index.
 * @property {(query: QueryInput) => Promise<{ count: number, lastKey: object|null }>} count  One page.
 * @property {(action: WriteAction) => Promise<object|null>} write  One conditional write; an update returns the new item.
 * @property {(actions: Array<WriteAction>) => Promise<void>} transact  All or nothing.
 * @property {(requests: Array<BatchRequest>) => Promise<{ unprocessed: Array<BatchRequest> }>} batchWrite  At most 25 requests, not atomic, no conditions.
 *
 * @typedef {{ put: object } | { delete: TableKey }} BatchRequest
 */

/** @returns {Condition} */
export const itemExists = () => ({ op: 'exists' });
/** @returns {Condition} */
export const itemNotExists = () => ({ op: 'notExists' });
/** Conditions compare plain values only: DynamoDB would compare objects by content, JavaScript by identity. */
function plain(value) {
  if (typeof value === 'object' && value !== null) throw new InternalInvariantError('Conditions compare plain values only.');
  return value;
}

/** @returns {Condition} */
export const equals = (name, value) => ({ op: 'equals', name, value: plain(value) });
/** @returns {Condition} */
export const isOneOf = (name, values) => ({ op: 'oneOf', name, values: values.map(plain) });
/** @returns {Condition} */
export const allOf = (...terms) => ({ op: 'and', terms });
/** @returns {Condition} */
export const anyOf = (...terms) => ({ op: 'or', terms });

/**
 * A condition did not hold, so nothing was written. `failedIndexes` are positions in the action list.
 * Repositories translate this into a domain error; it never leaves the persistence package.
 */
export class ConditionFailedError extends Error {
  /** @param {Array<number>} failedIndexes */
  constructor(failedIndexes) {
    super(`Condition failed for action(s) ${failedIndexes.join(', ')}.`);
    this.name = 'ConditionFailedError';
    this.failedIndexes = failedIndexes;
  }
}

/** Another transaction kept touching the same items; nothing was written. */
export class WriteContentionError extends Error {
  constructor() {
    super('The items are being changed by another transaction.');
    this.name = 'WriteContentionError';
  }
}

/**
 * Key that an action targets.
 * @param {WriteAction} action
 * @returns {TableKey}
 */
export function actionKey(action) {
  const { PK, SK } = action.kind === 'put' ? action.item : action.key;
  return { PK, SK };
}

/**
 * Reject actions that could do something other than what the caller meant. Both tables call this, so a
 * mistake shows up in local tests and not only against DynamoDB.
 * @param {WriteAction} action
 */
export function assertAction(action) {
  const fail = (reason) => {
    throw new InternalInvariantError(`Invalid ${action.kind} action: ${reason}.`);
  };
  const key = actionKey(action);
  if (!key.PK || !key.SK) fail('PK and SK are required');
  if (action.kind === 'check' && !action.condition) fail('a check needs a condition');
  if (action.kind === 'update') {
    // An unconditional update would create the item when it does not exist (§5.3: no blind writes).
    if (!action.condition) fail('an update needs a condition');
    const names = [...Object.keys(action.set ?? {}), ...Object.keys(action.add ?? {}), ...(action.remove ?? [])];
    if (names.length === 0) fail('nothing to change');
    if (new Set(names).size !== names.length) fail('an attribute is changed twice');
    if (names.some((n) => n === 'PK' || n === 'SK')) fail('keys cannot be changed');
    if (Object.values(action.set ?? {}).includes(undefined)) fail('undefined cannot be stored');
  }
}
