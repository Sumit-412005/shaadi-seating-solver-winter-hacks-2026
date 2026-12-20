import { buildRelationshipId, generateImportId } from '@shaadi/domain';
import { createInMemoryTable } from '@shaadi/persistence';
import { expect } from 'vitest';
import { createLocalClient } from '../../src/local/httpEvent.js';
import { createLocalBackend } from '../../src/local/localBackend.js';
import { createIdGenerator } from '../../src/utils/ids.js';
import { createLogger } from '../../src/utils/logger.js';

export const START_TIME = Date.parse('2026-12-18T10:00:00.000Z');

/** Enough to find good plans for a dozen guests within milliseconds. */
export const FAST_BUDGET = { restarts: 1, iterationsPerRestart: 2000, incrementalIterations: 1000, plateauIterations: 1000, maxRepairSteps: 500 };

/** A ULID for the n-th import of a test. */
export const importId = (n) => `01JF${String(n).padStart(22, '0')}`;

/**
 * The generator of production with a fixed start instead of time and chance: the n-th ID is the same in every
 * run. Each call returns a generator with its own count, so tests cannot influence each other.
 * @param {number} [seed]  Another seed (a 32-bit integer) gives other IDs.
 */
export function createTestIds(seed = 0) {
  const bytes = new Uint8Array(10);
  new DataView(bytes.buffer).setUint32(1, seed);
  return createIdGenerator({ clock: () => START_TIME, randomBytes: () => bytes });
}

const WRITE_METHODS = new Set(['write', 'transact', 'batchWrite']);

/**
 * The backend as it runs locally, with everything a test needs to control or observe:
 * - `faults[method]` replaces a method of the table from then on; it gets the original first,
 * - `writes()` counts the successful writes, to prove that a refused request wrote nothing,
 * - `logs` has all log entries,
 * - the clock moves by one millisecond whenever it is read,
 * - `newId` gives the same IDs in every run; pass `createTestIds(seed)` for others.
 *
 * `table` is the table to use instead of a new one in memory.
 */
export function createTestBackend({ table: original = createInMemoryTable(), newId = createTestIds(), ...options } = {}) {
  const faults = {};
  let writes = 0;
  const table = Object.fromEntries(
    Object.entries(original).map(([name, method]) => [
      name,
      name === 'size'
        ? method
        : async (...args) => {
            const result = await (faults[name] ? faults[name](method, ...args) : method(...args));
            if (WRITE_METHODS.has(name)) writes += 1;
            return result;
          },
    ]),
  );
  let ms = START_TIME;
  const logs = [];
  const backend = createLocalBackend({
    table,
    batchOptions: { sleep: async () => {} },
    sleep: async () => {},
    clock: () => ++ms,
    newId,
    logger: createLogger({ level: 'debug', write: (line) => logs.push(JSON.parse(line)) }),
    ...options,
  });
  return { ...backend, newId, table, faults, logs, writes: () => writes, as: (sub) => createLocalClient(backend.api, { sub }) };
}

/**
 * A small wedding: 18 seats, 10 confirmed guests. `g1` needs a warm wheelchair seat, `g2` and `g5` must not
 * share a table, `g8` and `g9` are friends, `g11` and `g12` have not answered and `g13` does not come.
 */
export const WEDDING = Object.freeze({
  families: [
    { externalId: 'sharma', name: 'Sharma', side: 'BRIDE' },
    { externalId: 'patel', name: 'Patel', side: 'GROOM' },
  ],
  tables: [
    { externalId: 't1', label: 'Table 1', capacity: 6, wheelchairSlots: 2, zone: 'WARM' },
    { externalId: 't2', label: 'Table 2', capacity: 6, zone: 'NEUTRAL' },
    { externalId: 't3', label: 'Table 3', capacity: 6, wheelchairSlots: 1, zone: 'DRAFT_PRONE' },
  ],
  guests: [
    { externalId: 'g1', firstName: 'Asha', lastName: 'Sharma', familyExternalId: 'sharma', requiresWheelchair: true, requiresWarmSeating: true, dietaryNotes: 'No peanuts' },
    { externalId: 'g2', firstName: 'Bela', lastName: 'Sharma', familyExternalId: 'sharma' },
    { externalId: 'g3', firstName: 'Chand', lastName: 'Sharma', familyExternalId: 'sharma' },
    { externalId: 'g4', firstName: 'Devi', lastName: 'Sharma', familyExternalId: 'sharma' },
    { externalId: 'g5', firstName: 'Esha', lastName: 'Patel', familyExternalId: 'patel' },
    { externalId: 'g6', firstName: 'Farhan', lastName: 'Patel', familyExternalId: 'patel' },
    { externalId: 'g7', firstName: 'Gita', lastName: 'Patel', familyExternalId: 'patel' },
    { externalId: 'g8', firstName: 'Hari', preferredZone: 'NEUTRAL' },
    { externalId: 'g9', firstName: 'Indu' },
    { externalId: 'g10', firstName: 'Jaya' },
    { externalId: 'g11', firstName: 'Kiran', lastName: 'Patel', familyExternalId: 'patel', rsvpStatus: 'PENDING' },
    { externalId: 'g12', firstName: 'Lalit', rsvpStatus: 'PENDING' },
    { externalId: 'g13', firstName: 'Mira', rsvpStatus: 'DECLINED' },
  ].map((guest) => ({ rsvpStatus: 'CONFIRMED', ...guest })),
  relationships: [
    { guestExternalIdA: 'g2', guestExternalIdB: 'g5', type: 'CONFLICT' },
    { guestExternalIdA: 'g8', guestExternalIdB: 'g9', type: 'FRIEND', priority: 2 },
  ],
});

/**
 * An event with the small wedding (or other seating data), and shortcuts for its planner.
 * @param {{ data?: object, event?: object, backend?: ReturnType<typeof createTestBackend> }} [options]
 */
export async function createWorld({ data = WEDDING, event: eventInput = {}, backend = createTestBackend() } = {}) {
  const call = backend.as('planner');
  const created = await call('POST', '/events', { name: 'Winter wedding', eventDate: '2026-12-20', optimizerDefaults: { budget: FAST_BUDGET }, ...eventInput });
  expect(created.status).toBe(201);
  const eventId = created.body.event.id;
  const event = `/events/${eventId}`;
  if (data) {
    const imported = await call('POST', `${event}/import`, { importId: importId(1), ...data });
    expect(imported.body.import?.status, JSON.stringify(imported.body)).toBe('COMPLETED');
  }

  const id = {
    family: (externalId) => generateImportId(eventId, 'FAMILY', externalId),
    guest: (externalId) => generateImportId(eventId, 'GUEST', externalId),
    table: (externalId) => generateImportId(eventId, 'TABLE', externalId),
    relationship: (a, b) => buildRelationshipId(id.guest(a), id.guest(b)),
  };

  /** Call the API and insist on the expected status. */
  async function must(status, method, url, body) {
    const response = await call(method, url, body);
    expect(response.status, `${method} ${url}: ${JSON.stringify(response.body)}`).toBe(status);
    return response.body;
  }

  /** Call the API with a request that must be refused, and prove that nothing was written. */
  async function refused(status, code, method, url, body, client = call) {
    const before = backend.writes();
    const response = await client(method, url, body);
    expect({ status: response.status, code: response.body?.error?.code }, JSON.stringify(response.body)).toEqual({ status, code });
    expect(backend.writes()).toBe(before);
    return response.body.error;
  }

  /** Start a job, wait for its end and return it. */
  async function runJob(kind, options = {}) {
    const { job } = await must(202, 'POST', `${event}/${kind}`, options);
    await backend.idle();
    return (await must(200, 'GET', `${event}/jobs/${job.id}`)).job;
  }

  const getEvent = async () => (await must(200, 'GET', event)).event;
  const getGuest = async (externalId) => (await must(200, 'GET', `${event}/guests/${id.guest(externalId)}`)).guest;
  const getPlan = (planId) => must(200, 'GET', `${event}/plans/${planId}`);
  const history = async () => (await must(200, 'GET', `${event}/history?limit=100`)).entries;

  /** Compute and activate a plan. @returns {Promise<{ plan: object, assignments: Array<object> }>} */
  async function activatePlan(kind = 'optimize', options = {}) {
    const job = await runJob(kind, { activateOnSuccess: true, ...options });
    expect(job.status).toBe('SUCCEEDED');
    const active = await must(200, 'GET', `${event}/plans/active`);
    expect(active.plan.id).toBe(job.resultPlanId);
    return active;
  }

  /** Change RSVP states: `{ g5: 'DECLINED' }`. */
  async function setRsvp(changes) {
    const updates = [];
    for (const [externalId, rsvpStatus] of Object.entries(changes)) {
      const guest = await getGuest(externalId);
      updates.push({ guestId: guest.id, rsvpStatus, version: guest.version });
    }
    return must(200, 'POST', `${event}/guests/rsvp`, { updates });
  }

  return { backend, call, must, refused, eventId, event, id, runJob, getEvent, getGuest, getPlan, history, activatePlan, setRsvp, snapshot: () => backend.repositories.events.loadSnapshot(eventId) };
}

/** The assignment of a guest. */
export const seatOf = (assignments, guestId) => assignments.find((assignment) => assignment.guestId === guestId);

/**
 * The target of a `MOVE` to a free seat at one of these tables, which have six seats each in `WEDDING`.
 * Which seats are free follows from the search of the optimizer, so a test must not assume it.
 */
export function freeSeat(assignments, tableIds, seatNumbers = [6, 5, 4, 3, 2, 1]) {
  for (const toTableId of tableIds) {
    const toSeatNumber = seatNumbers.find((n) => !assignments.some((a) => a.tableId === toTableId && a.seatNumber === n));
    if (toSeatNumber !== undefined) return { toTableId, toSeatNumber };
  }
  throw new Error('There is no free seat.');
}
