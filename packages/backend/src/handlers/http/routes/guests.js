import { RSVP_STATUS } from '@shaadi/domain';
import { created, noContent, ok } from '../../../utils/httpResponse.js';
import { flag, oneOf, text } from '../query.js';

const COLLECTION = '/events/{eventId}/guests';
const ITEM = `${COLLECTION}/{guestId}`;

/** @param {ReturnType<typeof import('../../../services/index.js').createServices>} services @returns {Array<import('../router.js').Route>} */
export const guestRoutes = ({ guests }) => [
  {
    method: 'GET',
    path: COLLECTION,
    query: { rsvpStatus: oneOf(RSVP_STATUS), familyId: text, requiresWheelchair: flag, requiresWarmSeating: flag, search: text },
    handle: async ({ caller, params, query }) => ok({ guests: await guests.list(caller, params.eventId, query) }),
  },
  { method: 'POST', path: COLLECTION, handle: async ({ caller, params, body }) => created({ guest: await guests.create(caller, params.eventId, body) }) },
  { method: 'POST', path: `${COLLECTION}/rsvp`, handle: async ({ caller, params, body }) => ok(await guests.updateRsvpBatch(caller, params.eventId, body)) },
  { method: 'GET', path: ITEM, handle: async ({ caller, params }) => ok({ guest: await guests.get(caller, params.eventId, params.guestId) }) },
  { method: 'PATCH', path: ITEM, handle: async ({ caller, params, body }) => ok({ guest: await guests.update(caller, params.eventId, params.guestId, body) }) },
  {
    method: 'DELETE',
    path: ITEM,
    handle: async ({ caller, params }) => {
      await guests.remove(caller, params.eventId, params.guestId);
      return noContent();
    },
  },
];
