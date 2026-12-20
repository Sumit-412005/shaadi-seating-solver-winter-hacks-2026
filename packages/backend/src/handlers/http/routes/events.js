import { accepted, created, ok } from '../../../utils/httpResponse.js';
import { PAGE_PARAMETERS, withPageSize } from '../query.js';

/** @param {ReturnType<typeof import('../../../services/index.js').createServices>} services @returns {Array<import('../router.js').Route>} */
export const eventRoutes = ({ events }) => [
  { method: 'GET', path: '/events', query: PAGE_PARAMETERS, handle: async ({ caller, query }) => ok(await events.list(caller, withPageSize(query))) },
  { method: 'POST', path: '/events', handle: async ({ caller, body }) => created({ event: await events.create(caller, body) }) },
  { method: 'GET', path: '/events/{eventId}', handle: async ({ caller, params }) => ok(await events.get(caller, params.eventId)) },
  { method: 'PATCH', path: '/events/{eventId}', handle: async ({ caller, params, body }) => ok({ event: await events.update(caller, params.eventId, body) }) },
  { method: 'DELETE', path: '/events/{eventId}', handle: async ({ caller, params }) => accepted(await events.remove(caller, params.eventId)) },
  { method: 'GET', path: '/events/{eventId}/summary', handle: async ({ caller, params }) => ok({ summary: await events.summarize(caller, params.eventId) }) },
];
