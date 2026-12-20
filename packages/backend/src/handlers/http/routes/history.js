import { ok } from '../../../utils/httpResponse.js';
import { PAGE_PARAMETERS, withPageSize } from '../query.js';

/** @param {ReturnType<typeof import('../../../services/index.js').createServices>} services @returns {Array<import('../router.js').Route>} */
export const historyRoutes = ({ history }) => [
  {
    method: 'GET',
    path: '/events/{eventId}/history',
    query: PAGE_PARAMETERS,
    handle: async ({ caller, params, query }) => ok(await history.list(caller, params.eventId, withPageSize(query))),
  },
];
