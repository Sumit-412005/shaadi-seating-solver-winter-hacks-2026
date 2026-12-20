/**
 * The routes of the backend that the app uses (`ARCHITECTURE.md` §6.2), one function each.
 * @param {ReturnType<typeof import('./client.js').createApiClient>} request
 */
export function createSeatingApi(request) {
  const event = (eventId) => `/events/${encodeURIComponent(eventId)}`;
  const at = (eventId, collection, id) => `${event(eventId)}/${collection}/${encodeURIComponent(id)}`;

  return {
    /** All events of the planner, however many pages the backend needs for them. */
    listEvents: async (options) => {
      const events = [];
      let cursor;
      do {
        const page = await request('GET', '/events', { query: { limit: 100, cursor }, ...options });
        events.push(...page.events);
        cursor = page.nextCursor;
      } while (cursor);
      return events;
    },
    createEvent: async (input) => (await request('POST', '/events', { body: input })).event,
    getEvent: async (eventId, options) => (await request('GET', event(eventId), options)).event,
    updateEvent: async (eventId, input) => (await request('PATCH', event(eventId), { body: input })).event,
    getSummary: async (eventId, options) => (await request('GET', `${event(eventId)}/summary`, options)).summary,

    listFamilies: async (eventId, options) => (await request('GET', `${event(eventId)}/families`, options)).families,
    createFamily: async (eventId, input) => (await request('POST', `${event(eventId)}/families`, { body: input })).family,

    updateFamily: async (eventId, familyId, input) => (await request('PATCH', at(eventId, 'families', familyId), { body: input })).family,
    deleteFamily: (eventId, familyId) => request('DELETE', at(eventId, 'families', familyId)),

    listGuests: async (eventId, options) => (await request('GET', `${event(eventId)}/guests`, options)).guests,
    createGuest: async (eventId, input) => (await request('POST', `${event(eventId)}/guests`, { body: input })).guest,
    updateGuest: async (eventId, guestId, input) => (await request('PATCH', at(eventId, 'guests', guestId), { body: input })).guest,
    deleteGuest: (eventId, guestId) => request('DELETE', at(eventId, 'guests', guestId)),
    /** Up to 50 guests, all or none. @returns {Promise<{ guests: Array<object>, impact: object }>} */
    updateRsvps: (eventId, updates) => request('POST', `${event(eventId)}/guests/rsvp`, { body: { updates } }),

    listRelationships: async (eventId, options) => (await request('GET', `${event(eventId)}/relationships`, options)).relationships,
    createRelationship: async (eventId, input) => (await request('POST', `${event(eventId)}/relationships`, { body: input })).relationship,
    deleteRelationship: (eventId, relationshipId) => request('DELETE', at(eventId, 'relationships', relationshipId)),

    listTables: async (eventId, options) => (await request('GET', `${event(eventId)}/tables`, options)).tables,
    createTable: async (eventId, input) => (await request('POST', `${event(eventId)}/tables`, { body: input })).table,
    updateTable: async (eventId, tableId, input) => (await request('PATCH', at(eventId, 'tables', tableId), { body: input })).table,
    deleteTable: (eventId, tableId, { force = false } = {}) => request('DELETE', at(eventId, 'tables', tableId), { query: force ? { force } : {} }),

    importSample: async (eventId) => (await request('POST', `${event(eventId)}/import/sample`, { body: {} })).import,
    importDocument: async (eventId, document) => (await request('POST', `${event(eventId)}/import`, { body: document })).import,

    /** @returns {Promise<{ report: object, inputDataVersion: number }>} */
    checkFeasibility: (eventId) => request('POST', `${event(eventId)}/feasibility`, { body: {}, isRead: true }),
    /** @param {'FULL'|'INCREMENTAL'} mode  `INCREMENTAL` starts from the active plan. */
    startJob: async (eventId, mode, options = {}) =>
      (await (mode === 'FULL' ? request('POST', `${event(eventId)}/optimize`, { body: options }) : request('POST', `${event(eventId)}/reoptimize`, { body: { mode, ...options } }))).job,
    getJob: async (eventId, jobId, options) => (await request('GET', at(eventId, 'jobs', jobId), options)).job,
    /** @returns {Promise<{ jobs: Array<object>, nextCursor: string|null }>} Newest first. */
    listJobs: (eventId, { limit = 1, ...options } = {}) => request('GET', `${event(eventId)}/jobs`, { query: { limit }, ...options }),

    /** @returns {Promise<{ plans: Array<object>, nextCursor: string|null }>} Newest first, without seats. */
    listPlans: (eventId, { cursor, ...options } = {}) => request('GET', `${event(eventId)}/plans`, { query: { limit: 20, cursor }, ...options }),
    /** @returns {Promise<{ plan: object, assignments: Array<object>|null }>} */
    getPlan: (eventId, planId, options) => request('GET', at(eventId, 'plans', planId), options),
    getActivePlan: (eventId, options) => request('GET', `${event(eventId)}/plans/active`, options),
    validatePlan: (eventId, planId, options) => request('POST', `${at(eventId, 'plans', planId)}/validate`, { body: {}, isRead: true, ...options }),
    diffPlan: (eventId, planId, { baselinePlanId, ...options } = {}) => request('GET', `${at(eventId, 'plans', planId)}/diff`, { query: { baselinePlanId }, ...options }),
    activatePlan: async (eventId, planId, input) => (await request('POST', `${at(eventId, 'plans', planId)}/activate`, { body: input })).plan,
    adjustPlan: (eventId, planId, input) => request('POST', `${at(eventId, 'plans', planId)}/adjustments`, { body: input }),

    /** @returns {Promise<{ entries: Array<object>, nextCursor: string|null }>} Newest first. */
    listHistory: (eventId, { cursor, limit = 25, ...options } = {}) => request('GET', `${event(eventId)}/history`, { query: { limit, cursor }, ...options }),
  };
}
