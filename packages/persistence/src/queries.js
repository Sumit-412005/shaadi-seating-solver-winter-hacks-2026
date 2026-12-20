import { InputValidationError, InternalInvariantError } from '@shaadi/domain';

/**
 * Read every page of a query.
 * @param {import('./table/actions.js').TableGateway} table
 * @param {import('./table/actions.js').QueryInput} query
 * @returns {Promise<Array<object>>}
 */
export async function queryAll(table, query) {
  const items = [];
  let startKey = null;
  do {
    const page = await table.query({ ...query, startKey });
    items.push(...page.items);
    startKey = page.lastKey;
  } while (startKey);
  return items;
}

/**
 * Number of items of a query, over all its pages.
 * @param {import('./table/actions.js').TableGateway} table
 * @param {import('./table/actions.js').QueryInput} query
 * @returns {Promise<number>}
 */
export async function countAll(table, query) {
  let total = 0;
  let startKey = null;
  do {
    const page = await table.count({ ...query, startKey });
    total += page.count;
    startKey = page.lastKey;
  } while (startKey);
  return total;
}

/**
 * A cursor holds nothing but the sort key of the last item a client has seen. The partition always comes
 * from the authorized request, so a forged cursor cannot reach another event or another owner.
 * @param {string} sortKey
 * @returns {string}
 */
export const encodeCursor = (sortKey) => Buffer.from(sortKey, 'utf8').toString('base64url');

/**
 * @param {unknown} cursor
 * @param {string} skPrefix  Prefix that every sort key of this list has.
 * @returns {string}
 */
export function decodeCursor(cursor, skPrefix) {
  const sortKey = typeof cursor === 'string' && cursor.length <= 512 ? Buffer.from(cursor, 'base64url').toString('utf8') : '';
  if (!sortKey.startsWith(skPrefix) || encodeCursor(sortKey) !== cursor) {
    throw new InputValidationError('The cursor is not valid for this list.', { field: 'cursor', code: 'INVALID_CURSOR' });
  }
  return sortKey;
}

/**
 * Read one page for a client. One more item than requested is read, so `nextCursor` is `null` exactly
 * when nothing follows.
 *
 * @param {import('./table/actions.js').TableGateway} table
 * @param {import('./table/actions.js').QueryInput} query
 * @param {{ limit: number, cursor?: string|null, startKeyOf: (sortKey: string) => object, sortKeyName?: 'SK'|'GSI1SK' }} page
 * @returns {Promise<{ items: Array<object>, nextCursor: string|null }>}
 */
export async function queryPage(table, query, { limit, cursor = null, startKeyOf, sortKeyName = 'SK' }) {
  if (!Number.isInteger(limit) || limit < 1) throw new InternalInvariantError('A page needs a positive integer limit.');
  const items = [];
  let startKey = cursor === null ? null : startKeyOf(decodeCursor(cursor, query.skPrefix));
  do {
    const page = await table.query({ ...query, limit: limit + 1 - items.length, startKey });
    items.push(...page.items);
    startKey = page.lastKey;
  } while (startKey && items.length <= limit);
  const selected = items.slice(0, limit);
  return { items: selected, nextCursor: items.length > limit ? encodeCursor(selected.at(-1)[sortKeyName]) : null };
}
