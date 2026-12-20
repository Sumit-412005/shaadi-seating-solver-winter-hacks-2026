import { InternalInvariantError } from '@shaadi/domain';
import { MAX_BATCH_REQUESTS } from '../batchWriter.js';
import { GSI1 } from '../keys.js';
import { assertTransaction } from '../transactions.js';
import { ConditionFailedError, actionKey, assertAction } from './actions.js';

/** DynamoDB's item size limit. Measured on JSON here, which is close enough to catch a design mistake. */
const MAX_ITEM_BYTES = 400 * 1024;

/**
 * Deep copy of a value as DynamoDB would store it: `undefined` properties are dropped, and anything that
 * the document client could not store faithfully is an error instead of a silent difference.
 * @param {unknown} value
 * @param {string} path
 */
function stored(value, path) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map((entry, i) => stored(entry, `${path}[${i}]`));
  if (typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .map(([name, entry]) => [name, stored(entry, `${path}.${name}`)]),
    );
  }
  throw new InternalInvariantError(`Cannot store the value at ${path}.`);
}

/** @param {object} item */
function withinSizeLimit(item) {
  if (Buffer.byteLength(JSON.stringify(item)) > MAX_ITEM_BYTES) {
    throw new InternalInvariantError('Item size has exceeded the maximum allowed size.', { PK: item.PK, SK: item.SK });
  }
  return item;
}

/**
 * @param {import('./actions.js').Condition|undefined} condition
 * @param {object|undefined} item
 * @returns {boolean}
 */
function holds(condition, item) {
  if (!condition) return true;
  switch (condition.op) {
    case 'exists':
      return item !== undefined;
    case 'notExists':
      return item === undefined;
    case 'equals':
      return item !== undefined && item[condition.name] === condition.value;
    case 'oneOf':
      return item !== undefined && condition.values.includes(item[condition.name]);
    case 'and':
      return condition.terms.every((term) => holds(term, item));
    case 'or':
      return condition.terms.some((term) => holds(term, item));
    default:
      throw new InternalInvariantError(`Unknown condition "${condition.op}".`);
  }
}

/**
 * The single table, kept in the memory of this process. **This is not DynamoDB and it persists nothing**:
 * all data is gone when the process ends. It exists so that tests and local development can run the real
 * repositories without AWS, and it follows DynamoDB where that matters to them: conditional writes,
 * all-or-nothing transactions and their limits, non-atomic batches, pages, and no shared references.
 *
 * @param {{ maxPageItems?: number }} [options]  Smaller pages exercise the pagination code.
 * @returns {import('./actions.js').TableGateway & { size: () => number }}
 */
export function createInMemoryTable({ maxPageItems = 1000 } = {}) {
  /** @type {Map<string, Map<string, object>>} */
  const partitions = new Map();
  const read = ({ PK, SK }) => partitions.get(PK)?.get(SK);

  /** The item as an action leaves it; `undefined` for none. This only computes it, and fails if the action cannot be carried out. */
  function resultOf(action) {
    if (action.kind === 'delete') return undefined;
    const key = actionKey(action);
    const current = read(key);
    if (action.kind === 'check') return current;
    if (action.kind === 'put') return withinSizeLimit(stored(action.item, 'item'));
    const next = { ...current, ...stored(action.set ?? {}, 'set') };
    for (const [name, delta] of Object.entries(action.add ?? {})) {
      if (typeof current?.[name] !== 'number') throw new InternalInvariantError(`Cannot add to "${name}": it is not a number.`);
      next[name] = current[name] + delta;
    }
    for (const name of action.remove ?? []) delete next[name];
    return withinSizeLimit({ ...next, ...key });
  }

  /**
   * Carry out all actions or none. Every result is computed before the first one is stored, because an
   * action can still fail although its condition holds. There is no `await` here, so nothing interleaves.
   */
  function applyAll(actions) {
    const results = actions.map((action) => [actionKey(action), resultOf(action)]);
    for (const [{ PK, SK }, item] of results) {
      if (item === undefined) {
        partitions.get(PK)?.delete(SK);
      } else {
        if (!partitions.has(PK)) partitions.set(PK, new Map());
        partitions.get(PK).set(SK, item);
      }
    }
  }

  /** @param {Array<import('./actions.js').WriteAction>} actions */
  function writeConditionally(actions) {
    actions.forEach(assertAction);
    const failed = actions.flatMap((action, i) => (holds(action.condition, read(actionKey(action))) ? [] : [i]));
    if (failed.length > 0) throw new ConditionFailedError(failed);
    applyAll(actions);
  }

  /** @param {import('./actions.js').QueryInput} input */
  function page({ pk, skPrefix = '', index, descending = false, limit = Infinity, startKey }) {
    const skName = index === GSI1 ? 'GSI1SK' : 'SK';
    const candidates = index === GSI1
      ? [...partitions.values()].flatMap((partition) => [...partition.values()]).filter((item) => item.GSI1PK === pk)
      : [...(partitions.get(pk)?.values() ?? [])];
    const direction = descending ? -1 : 1;
    const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0) * direction;
    const items = candidates
      .filter((item) => item[skName]?.startsWith(skPrefix) && (!startKey || compare(item[skName], startKey[skName]) > 0))
      .sort((a, b) => compare(a[skName], b[skName]));
    const size = Math.min(limit, maxPageItems);
    const selected = items.slice(0, size);
    const last = selected.at(-1);
    // Like DynamoDB: a full page reports where it stopped, even if nothing follows.
    const lastKey = last && selected.length === size
      ? { PK: last.PK, SK: last.SK, ...(index === GSI1 ? { GSI1PK: last.GSI1PK, GSI1SK: last.GSI1SK } : {}) }
      : null;
    return { selected, lastKey };
  }

  return {
    async get(key) {
      const item = read(key);
      return item ? structuredClone(item) : null;
    },

    async query(input) {
      const { selected, lastKey } = page(input);
      return { items: selected.map(({ PK, SK, ...rest }) => (input.keysOnly ? { PK, SK } : structuredClone({ PK, SK, ...rest }))), lastKey };
    },

    async count(input) {
      const { selected, lastKey } = page(input);
      return { count: selected.length, lastKey };
    },

    async write(action) {
      if (action.kind === 'check') throw new InternalInvariantError('A single write cannot be a "check".');
      writeConditionally([action]);
      return action.kind === 'update' ? structuredClone(read(action.key)) : null;
    },

    async transact(actions) {
      assertTransaction(actions);
      writeConditionally(actions);
    },

    async batchWrite(requests) {
      if (requests.length === 0 || requests.length > MAX_BATCH_REQUESTS) {
        throw new InternalInvariantError(`A batch has 1 to ${MAX_BATCH_REQUESTS} requests (got ${requests.length}).`);
      }
      const actions = requests.map((request) => (request.put ? { kind: 'put', item: request.put } : { kind: 'delete', key: request.delete }));
      if (new Set(actions.map((action) => JSON.stringify(actionKey(action)))).size !== actions.length) {
        throw new InternalInvariantError('A batch cannot contain the same key twice.');
      }
      applyAll(actions);
      return { unprocessed: [] };
    },

    /** Number of stored items (tests only). */
    size: () => [...partitions.values()].reduce((sum, partition) => sum + partition.size, 0),
  };
}
