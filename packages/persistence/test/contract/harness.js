import { beforeEach } from 'vitest';
import { createRepositories } from '../../src/index.js';
import { EVENT_ID, anEvent, intercept } from '../helpers/fixtures.js';

/** Retries of the batch writer without real waiting. */
const batchOptions = { sleep: async () => {} };

/**
 * Resolves to the error of a promise that has to fail.
 * @param {Promise<unknown>} promise
 * @returns {Promise<any>}
 */
export const failure = (promise) =>
  promise.then(
    (value) => {
      throw new Error(`Expected a failure, got ${JSON.stringify(value)}`);
    },
    (error) => error,
  );

/**
 * Fresh repositories with one stored event before every test. Pages are small, so every list is read in
 * several parts.
 * @param {(options?: { maxPageItems?: number }) => import('../../src/table/actions.js').TableGateway} createTable
 */
export function useRepositories(createTable) {
  const db = {};
  beforeEach(async () => {
    const table = createTable({ maxPageItems: 7 });
    Object.assign(db, createRepositories({ table, batchOptions }), {
      table,
      /** Repositories on the same data, with some table methods replaced (see `intercept`). */
      withTable: (replacements) => createRepositories({ table: intercept(table, replacements), batchOptions }),
      /**
       * Repositories in which somebody else's change happens right before the first transaction: the gap
       * between reading and writing.
       */
      withInterference(change) {
        let pending = true;
        return this.withTable({
          async transact(transact, actions) {
            if (pending) {
              pending = false;
              await change();
            }
            return transact(actions);
          },
        });
      },
      event: () => db.events.get(EVENT_ID),
      historyEntries: async () => (await db.history.listNewestFirst(EVENT_ID, { limit: 100 })).items,
    });
    await db.events.create(anEvent());
  });
  return db;
}
