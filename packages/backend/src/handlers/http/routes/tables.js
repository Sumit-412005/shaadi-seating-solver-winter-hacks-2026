import { TABLE_ZONE } from '@shaadi/domain';
import { created, noContent, ok } from '../../../utils/httpResponse.js';
import { flag, oneOf } from '../query.js';

const COLLECTION = '/events/{eventId}/tables';
const ITEM = `${COLLECTION}/{tableId}`;

/** @param {ReturnType<typeof import('../../../services/index.js').createServices>} services @returns {Array<import('../router.js').Route>} */
export const tableRoutes = ({ tables }) => [
  {
    method: 'GET',
    path: COLLECTION,
    query: { zone: oneOf(TABLE_ZONE) },
    handle: async ({ caller, params, query }) => ok({ tables: await tables.list(caller, params.eventId, query) }),
  },
  { method: 'POST', path: COLLECTION, handle: async ({ caller, params, body }) => created({ table: await tables.create(caller, params.eventId, body) }) },
  { method: 'GET', path: ITEM, handle: async ({ caller, params }) => ok({ table: await tables.get(caller, params.eventId, params.tableId) }) },
  { method: 'PATCH', path: ITEM, handle: async ({ caller, params, body }) => ok({ table: await tables.update(caller, params.eventId, params.tableId, body) }) },
  {
    method: 'DELETE',
    path: ITEM,
    query: { force: flag },
    handle: async ({ caller, params, query }) => {
      await tables.remove(caller, params.eventId, params.tableId, query);
      return noContent();
    },
  },
];
