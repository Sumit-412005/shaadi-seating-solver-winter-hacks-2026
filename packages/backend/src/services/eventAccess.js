import { AuthorizationError, ENTITY_TYPE, EVENT_STATUS, ID_PREFIX, NotFoundError, isValidEntityId } from '@shaadi/domain';

/** @param {string} eventId */
export const eventNotFound = (eventId) => new NotFoundError('Event not found.', { entityType: ENTITY_TYPE.EVENT, entityId: eventId });

/**
 * The gate in front of every event-scoped operation (`ARCHITECTURE.md` §12, `NFR-05`): the event must
 * exist, belong to the caller, and not be in deletion.
 * @param {import('../ports.js').EventRepository} events
 */
export function createEventAccess(events) {
  /** The caller's event in any status. Only event deletion uses this, because it can be repeated. */
  async function requireOwnEvent(caller, eventId) {
    const event = isValidEntityId(eventId, ID_PREFIX.EVENT) ? await events.get(eventId) : null;
    if (!event) throw eventNotFound(eventId);
    if (event.ownerId !== caller.sub) throw new AuthorizationError('This event belongs to another user.');
    return event;
  }

  return {
    requireOwnEvent,

    /**
     * @param {import('../utils/auth.js').Caller} caller
     * @param {string} eventId
     * @returns {Promise<import('@shaadi/domain').WeddingEvent>}
     */
    async requireEvent(caller, eventId) {
      const event = await requireOwnEvent(caller, eventId);
      if (event.status !== EVENT_STATUS.ACTIVE) throw eventNotFound(eventId);
      return event;
    },
  };
}
