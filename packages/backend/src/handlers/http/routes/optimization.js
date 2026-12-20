import { accepted, ok } from '../../../utils/httpResponse.js';
import { PAGE_PARAMETERS, withPageSize } from '../query.js';

const EVENT = '/events/{eventId}';

/** @param {ReturnType<typeof import('../../../services/index.js').createServices>} services @returns {Array<import('../router.js').Route>} */
export const optimizationRoutes = ({ optimization }) => [
  { method: 'POST', path: `${EVENT}/feasibility`, handle: async ({ caller, params, body }) => ok(await optimization.checkFeasibility(caller, params.eventId, body)) },
  { method: 'POST', path: `${EVENT}/optimize`, handle: async ({ caller, params, body }) => accepted({ job: await optimization.startOptimization(caller, params.eventId, body) }) },
  { method: 'POST', path: `${EVENT}/reoptimize`, handle: async ({ caller, params, body }) => accepted({ job: await optimization.startReoptimization(caller, params.eventId, body) }) },
  {
    method: 'GET',
    path: `${EVENT}/jobs`,
    query: PAGE_PARAMETERS,
    handle: async ({ caller, params, query }) => ok(await optimization.listJobs(caller, params.eventId, withPageSize(query))),
  },
  { method: 'GET', path: `${EVENT}/jobs/{jobId}`, handle: async ({ caller, params }) => ok({ job: await optimization.getJob(caller, params.eventId, params.jobId) }) },
];
