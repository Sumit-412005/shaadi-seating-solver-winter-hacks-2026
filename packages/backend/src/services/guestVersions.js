import { ConflictError, ENTITY_TYPE, InputValidationError } from '@shaadi/domain';

/**
 * Read the guests of a batch request, and reject it with everything that is wrong: first the guests that
 * do not exist, then those that changed since the client read them. The transaction that follows checks the
 * versions again.
 *
 * @param {import('../ports.js').GuestRepository} guests
 * @param {string} eventId
 * @param {Array<{ guestId: string, version: number }>} entries
 * @param {string} consequence  Second half of the error message, for example "so no RSVP was updated".
 * @returns {Promise<Array<import('@shaadi/domain').Guest>>} The guests, in the order of the entries.
 */
export async function readGuestsAtVersion(guests, eventId, entries, consequence) {
  const stored = await Promise.all(entries.map(({ guestId }) => guests.get(eventId, guestId)));
  const unknown = entries.filter((_, i) => !stored[i]);
  if (unknown.length > 0) {
    throw new InputValidationError(
      `Some guests do not exist, ${consequence}.`,
      unknown.map(({ guestId }) => ({
        code: 'UNKNOWN_GUEST_REFERENCE',
        entityType: ENTITY_TYPE.GUEST,
        entityId: guestId,
        field: 'guestId',
        message: `Guest "${guestId}" does not exist in this event.`,
      })),
    );
  }
  const outdated = stored.filter((guest, i) => guest.version !== entries[i].version);
  if (outdated.length > 0) {
    throw new ConflictError(`Some guests were changed in the meantime, ${consequence}. Reload and try again.`, {
      details: outdated.map((guest) => ({ entityType: ENTITY_TYPE.GUEST, entityId: guest.id, currentVersion: guest.version })),
    });
  }
  return stored;
}
