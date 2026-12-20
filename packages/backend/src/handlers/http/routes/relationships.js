import { RELATION_TYPE } from '@shaadi/domain';
import { created, noContent, ok } from '../../../utils/httpResponse.js';
import { oneOf, text } from '../query.js';

const COLLECTION = '/events/{eventId}/relationships';
const ITEM = `${COLLECTION}/{relationshipId}`;

/** @param {ReturnType<typeof import('../../../services/index.js').createServices>} services @returns {Array<import('../router.js').Route>} */
export const relationshipRoutes = ({ relationships }) => [
  {
    method: 'GET',
    path: COLLECTION,
    query: { type: oneOf(RELATION_TYPE), guestId: text },
    handle: async ({ caller, params, query }) => ok({ relationships: await relationships.list(caller, params.eventId, query) }),
  },
  { method: 'POST', path: COLLECTION, handle: async ({ caller, params, body }) => created({ relationship: await relationships.create(caller, params.eventId, body) }) },
  { method: 'GET', path: ITEM, handle: async ({ caller, params }) => ok({ relationship: await relationships.get(caller, params.eventId, params.relationshipId) }) },
  { method: 'PATCH', path: ITEM, handle: async ({ caller, params, body }) => ok({ relationship: await relationships.update(caller, params.eventId, params.relationshipId, body) }) },
  {
    method: 'DELETE',
    path: ITEM,
    handle: async ({ caller, params }) => {
      await relationships.remove(caller, params.eventId, params.relationshipId);
      return noContent();
    },
  },
];
