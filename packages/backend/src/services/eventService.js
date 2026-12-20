import { ID_PREFIX, RELATION_TYPE, computeEventCapacitySummary, computeGuestDemandSummary, createWeddingEvent } from '@shaadi/domain';
import { parseEventUpdate, parseNewEvent } from '../validation/eventInput.js';
import { EVENT_KIND, assertCurrentVersion } from './entities.js';
import { eventNotFound } from './eventAccess.js';
import { eventView, planView } from './views.js';

/** Merge new optimizer defaults into the stored ones; what the request leaves out stays as it is. */
const mergeOptimizerDefaults = (current, changes) => ({
  weights: {
    FULL: { ...current.weights.FULL, ...changes.weights?.FULL },
    INCREMENTAL: { ...current.weights.INCREMENTAL, ...changes.weights?.INCREMENTAL },
  },
  budget: { ...current.budget, ...changes.budget },
  seed: changes.seed ?? current.seed,
});

/** Whether two field values are the same content. The stored and the new value come from the same merge, so their keys have the same order. */
const isSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Wedding events (`FR-01`).
 * @param {import('./index.js').ServiceContext} context
 */
export function createEventService({ repositories, access, cleanup, now, newId }) {
  const { events, plans } = repositories;

  return {
    async create(caller, input) {
      const event = createWeddingEvent({ ...parseNewEvent(input), id: newId(ID_PREFIX.EVENT), ownerId: caller.sub, createdAt: now() });
      return eventView(await events.create(event));
    },

    async list(caller, page) {
      const { items, nextCursor } = await events.listByOwner(caller.sub, page);
      return { events: items.map(eventView), nextCursor };
    },

    async get(caller, eventId) {
      const event = await access.requireEvent(caller, eventId);
      return { event: eventView(event), counts: await events.countEntities(eventId) };
    },

    /** The numbers behind the dashboard: guests and their needs, seats by zone, and the active plan. */
    async summarize(caller, eventId) {
      await access.requireEvent(caller, eventId);
      const snapshot = await events.loadSnapshot(eventId);
      if (!snapshot) throw eventNotFound(eventId);
      const { event, families, guests, relationships, tables } = snapshot;
      const activePlan = event.activePlanId ? await plans.get(eventId, event.activePlanId) : null;
      return {
        eventId,
        dataVersion: event.dataVersion,
        guests: computeGuestDemandSummary(guests),
        families: { totalFamilies: families.length },
        tables: computeEventCapacitySummary(tables),
        relationships: {
          conflicts: relationships.filter((r) => r.type === RELATION_TYPE.CONFLICT).length,
          friends: relationships.filter((r) => r.type === RELATION_TYPE.FRIEND).length,
        },
        activePlan: activePlan && planView(activePlan, event),
      };
    },

    /** Event details are not seating input, so a change does not make plans stale (`ADR-010`). */
    async update(caller, eventId, input) {
      const event = await access.requireEvent(caller, eventId);
      const { version, values } = parseEventUpdate(input);
      assertCurrentVersion(EVENT_KIND, event, version);
      const next = values.optimizerDefaults ? { ...values, optimizerDefaults: mergeOptimizerDefaults(event.optimizerDefaults, values.optimizerDefaults) } : values;
      const changes = Object.fromEntries(Object.entries(next).filter(([field, value]) => !isSame(value, event[field])));
      if (Object.keys(changes).length === 0) return eventView(event);
      return eventView(await events.update(event, changes, { now: now() }));
    },

    /**
     * Start the deletion of an event and everything in it (`ARCHITECTURE.md` §5.8). The event is gone for
     * every other operation at once; its records are removed in the background. If that did not start or
     * did not finish, the same request starts it again.
     */
    async remove(caller, eventId) {
      await access.requireOwnEvent(caller, eventId);
      const { status } = await events.markDeleting(eventId, { now: now() });
      await cleanup.request(eventId);
      return { eventId, status };
    },
  };
}
