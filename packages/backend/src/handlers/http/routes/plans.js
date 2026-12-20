import { PLAN_STATUS } from '@shaadi/domain';
import { ok } from '../../../utils/httpResponse.js';
import { PAGE_PARAMETERS, oneOf, text, withPageSize } from '../query.js';

const COLLECTION = '/events/{eventId}/plans';
const ITEM = `${COLLECTION}/{planId}`;

/** @param {ReturnType<typeof import('../../../services/index.js').createServices>} services @returns {Array<import('../router.js').Route>} */
export const planRoutes = ({ plans, adjustments }) => [
  {
    method: 'GET',
    path: COLLECTION,
    query: { ...PAGE_PARAMETERS, status: oneOf(PLAN_STATUS) },
    handle: async ({ caller, params, query }) => ok(await plans.list(caller, params.eventId, withPageSize(query))),
  },
  { method: 'GET', path: `${COLLECTION}/active`, handle: async ({ caller, params }) => ok(await plans.getActive(caller, params.eventId)) },
  { method: 'GET', path: ITEM, handle: async ({ caller, params }) => ok(await plans.get(caller, params.eventId, params.planId)) },
  { method: 'GET', path: `${ITEM}/assignments`, handle: async ({ caller, params }) => ok(await plans.getAssignments(caller, params.eventId, params.planId)) },
  { method: 'GET', path: `${ITEM}/diff`, query: { baselinePlanId: text }, handle: async ({ caller, params, query }) => ok(await plans.diff(caller, params.eventId, params.planId, query)) },
  { method: 'POST', path: `${ITEM}/validate`, handle: async ({ caller, params }) => ok(await plans.validate(caller, params.eventId, params.planId)) },
  { method: 'POST', path: `${ITEM}/activate`, handle: async ({ caller, params, body }) => ok(await plans.activate(caller, params.eventId, params.planId, body)) },
  { method: 'POST', path: `${ITEM}/adjustments`, handle: async ({ caller, params, body }) => ok(await adjustments.adjust(caller, params.eventId, params.planId, body)) },
];
