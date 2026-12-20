/**
 * The audit log of an event (`FR-12`). Its entries are written together with the changes they describe, so
 * there is nothing to create here.
 * @param {import('./index.js').ServiceContext} context
 */
export function createHistoryService({ repositories, access }) {
  return {
    /** @param {{ limit: number, cursor?: string }} page  Newest entries first. */
    async list(caller, eventId, page) {
      await access.requireEvent(caller, eventId);
      const { items, nextCursor } = await repositories.history.listNewestFirst(eventId, page);
      return { entries: items, nextCursor };
    },
  };
}
