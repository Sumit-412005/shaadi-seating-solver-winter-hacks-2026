import { ENTITY_TYPE } from '@shaadi/domain';
import { SK_PREFIX, historyKey } from '../keys.js';
import { createEntityStore } from './entityStore.js';

/**
 * The audit log of an event. It is read-only here on purpose: an entry is only ever written in the same
 * transaction as the change it describes (`appendHistory`), so the two cannot disagree.
 * @param {import('../table/actions.js').TableGateway} table
 */
export function createHistoryRepository(table) {
  const history = createEntityStore(table, { type: ENTITY_TYPE.HISTORY, label: 'History entry', skPrefix: SK_PREFIX.HISTORY, keyOf: historyKey });
  return { listNewestFirst: history.listNewestFirst };
}
