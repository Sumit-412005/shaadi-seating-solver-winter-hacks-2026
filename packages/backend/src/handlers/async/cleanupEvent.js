/**
 * Deletes all records of an event in status `DELETING` (`ARCHITECTURE.md` §5.8). It can be repeated at any
 * time; an interrupted run is completed by the next one.
 *
 * @param {{
 *   events: import('../../ports.js').EventRepository,
 *   logger: ReturnType<typeof import('../../utils/logger.js').createLogger>,
 *   clock?: () => number
 * }} options
 * @returns {(input: { eventId: string }) => Promise<{ deletedItems: number }>}
 */
export const createCleanupHandler =
  ({ events, logger, clock = Date.now }) =>
  async ({ eventId }) => {
    const startedAt = clock();
    const { deletedItems } = await events.purge(eventId);
    logger.info('Event deleted.', { eventId, deletedItems, durationMs: clock() - startedAt });
    return { deletedItems };
  };
