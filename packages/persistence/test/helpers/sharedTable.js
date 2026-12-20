import { isDeepStrictEqual } from 'node:util';
import { GSI1 } from '../../src/keys.js';

const PARTITION_KEYS = ['PK', 'GSI1PK'];
const INDEX_LAG_LIMIT_MS = 30_000;

/**
 * A part of a real table that looks like an empty table of its own. Creating a table in AWS takes several
 * seconds, so all contract tests share one: every partition key gets the prefix of its test.
 *
 * DynamoDB updates an index shortly after the table. The contract describes what the index has in the end,
 * so a query on the index first waits until it has the writes made through this gateway.
 *
 * @param {import('../../src/table/actions.js').TableGateway} table
 * @param {string} prefix
 * @param {{ maxPageItems?: number, sleep?: (ms: number) => Promise<void> }} [options]
 * @returns {import('../../src/table/actions.js').TableGateway}
 */
export function createTablePart(table, prefix, { maxPageItems = 1000, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  const change = (attributes, changed) =>
    attributes && Object.fromEntries(Object.entries(attributes).map(([name, value]) => [name, PARTITION_KEYS.includes(name) && typeof value === 'string' && value !== '' ? changed(value) : value]));
  const inside = (attributes) => change(attributes, (value) => prefix + value);
  const outside = (attributes) => change(attributes, (value) => value.slice(prefix.length));

  /** Keys of the items that were written with index keys. */
  const indexed = new Map();
  const remember = (key, attributes) => {
    if (attributes && 'GSI1PK' in attributes) indexed.set(`${key.PK} ${key.SK}`, { PK: key.PK, SK: key.SK });
  };
  const toAction = (action) => {
    remember(action.item ?? action.key, action.item ?? action.set);
    return { ...action, ...(action.item ? { item: inside(action.item) } : { key: inside(action.key) }), ...(action.set ? { set: inside(action.set) } : {}) };
  };
  const toRequest = (request) => {
    if (request.put) remember(request.put, request.put);
    return request.put ? { put: inside(request.put) } : { delete: inside(request.delete) };
  };

  async function indexIsCurrent(pk) {
    const stored = await Promise.all([...indexed.values()].map((key) => table.get(inside(key))));
    const bySortKey = (items) => items.sort((a, b) => (`${a.GSI1SK} ${a.PK} ${a.SK}` < `${b.GSI1SK} ${b.PK} ${b.SK}` ? -1 : 1));
    const inIndex = [];
    let startKey = null;
    do {
      const page = await table.query({ index: GSI1, pk: prefix + pk, startKey });
      inIndex.push(...page.items);
      startKey = page.lastKey;
    } while (startKey);
    return isDeepStrictEqual(bySortKey(inIndex), bySortKey(stored.filter((item) => item?.GSI1PK === prefix + pk)));
  }

  async function read(method, query) {
    if (query.index) {
      const end = Date.now() + INDEX_LAG_LIMIT_MS;
      while (!(await indexIsCurrent(query.pk))) {
        if (Date.now() > end) throw new Error(`The index did not follow the table within ${INDEX_LAG_LIMIT_MS / 1000} s.`);
        await sleep(100);
      }
    }
    const page = await table[method]({ ...query, pk: prefix + query.pk, limit: Math.min(query.limit ?? maxPageItems, maxPageItems), startKey: inside(query.startKey) });
    return { ...page, ...(page.items ? { items: page.items.map(outside) } : {}), lastKey: outside(page.lastKey) };
  }

  return {
    get: async (key) => outside(await table.get(inside(key))),
    query: (query) => read('query', query),
    count: (query) => read('count', query),
    write: async (action) => outside(await table.write(toAction(action))),
    transact: (actions) => table.transact(actions.map(toAction)),
    async batchWrite(requests) {
      const { unprocessed } = await table.batchWrite(requests.map(toRequest));
      return { unprocessed: unprocessed.map((request) => (request.put ? { put: outside(request.put) } : { delete: outside(request.delete) })) };
    },
  };
}
