import { FAMILY_SIDE } from '@shaadi/domain';
import { created, noContent, ok } from '../../../utils/httpResponse.js';
import { oneOf, text } from '../query.js';

const COLLECTION = '/events/{eventId}/families';
const ITEM = `${COLLECTION}/{familyId}`;

/** @param {ReturnType<typeof import('../../../services/index.js').createServices>} services @returns {Array<import('../router.js').Route>} */
export const familyRoutes = ({ families }) => [
  {
    method: 'GET',
    path: COLLECTION,
    query: { side: oneOf(FAMILY_SIDE), search: text },
    handle: async ({ caller, params, query }) => ok({ families: await families.list(caller, params.eventId, query) }),
  },
  { method: 'POST', path: COLLECTION, handle: async ({ caller, params, body }) => created({ family: await families.create(caller, params.eventId, body) }) },
  { method: 'GET', path: ITEM, handle: async ({ caller, params }) => ok(await families.get(caller, params.eventId, params.familyId)) },
  { method: 'PATCH', path: ITEM, handle: async ({ caller, params, body }) => ok({ family: await families.update(caller, params.eventId, params.familyId, body) }) },
  {
    method: 'DELETE',
    path: ITEM,
    handle: async ({ caller, params }) => {
      await families.remove(caller, params.eventId, params.familyId);
      return noContent();
    },
  },
  { method: 'POST', path: `${ITEM}/members`, handle: async ({ caller, params, body }) => ok(await families.changeMembers(caller, params.eventId, params.familyId, body)) },
];
