import {
  ID_PREFIX,
  RELATION_TYPE,
  RSVP_STATUS,
  SLOT_TYPE,
  TABLE_ZONE,
  createFamily,
  createGuest,
  createRelationship,
  createSeatAssignment,
  createTable,
  createWeddingEvent,
  deriveSlotType,
  generateId,
} from '@shaadi/domain';

export const FIXED_TIME = '2026-12-18T00:00:00.000Z';
export const { WARM, NEUTRAL, DRAFT_PRONE } = TABLE_ZONE;
export const { CONFIRMED, PENDING, DECLINED } = RSVP_STATUS;

/**
 * Deterministic, monotonically sortable ID (index order == ID order).
 * @param {string} prefix
 * @param {number} index
 * @returns {string}
 */
export function fixedId(prefix, index) {
  const bytes = new Uint8Array(10);
  bytes[6] = (index >> 24) & 0xff;
  bytes[7] = (index >> 16) & 0xff;
  bytes[8] = (index >> 8) & 0xff;
  bytes[9] = index & 0xff;
  return generateId(prefix, { timestampMs: 1_700_000_000_000 + index, randomBytes: bytes });
}

/**
 * Build a snapshot from a compact specification. Guest `i` gets `fixedId('gst', i + 1)`, so for
 * all-confirmed scenarios the spec index equals the solver's guest index (ID order); the same holds
 * for tables.
 *
 * @param {{
 *   tables: Array<{ capacity?: number, wheelchairSlots?: number, zone?: string }>,
 *   guests: Array<{ family?: number|null, rsvp?: string, wc?: boolean, warm?: boolean, pref?: string|null }>,
 *   families?: number,
 *   conflicts?: Array<[number, number]>,
 *   friends?: Array<[number, number, number?]>,
 *   event?: object
 * }} spec
 */
export function buildScenario(spec) {
  const event = createWeddingEvent({
    id: fixedId(ID_PREFIX.EVENT, 1),
    ownerId: 'usr_test',
    name: 'Optimizer Test Event',
    createdAt: FIXED_TIME,
    updatedAt: FIXED_TIME,
    ...(spec.event ?? {}),
  });
  const familyCount =
    spec.families ?? spec.guests.reduce((max, g) => (g.family !== null && g.family !== undefined ? Math.max(max, g.family + 1) : max), 0);
  const families = Array.from({ length: familyCount }, (_, i) =>
    createFamily({
      id: fixedId(ID_PREFIX.FAMILY, i + 1),
      eventId: event.id,
      name: `Family ${i + 1}`,
      createdAt: FIXED_TIME,
      updatedAt: FIXED_TIME,
    }),
  );
  const tables = spec.tables.map((t, i) =>
    createTable({
      id: fixedId(ID_PREFIX.TABLE, i + 1),
      eventId: event.id,
      label: `Table ${i + 1}`,
      capacity: t.capacity ?? 4,
      wheelchairSlots: t.wheelchairSlots ?? 0,
      zone: t.zone ?? NEUTRAL,
      createdAt: FIXED_TIME,
      updatedAt: FIXED_TIME,
    }),
  );
  const guests = spec.guests.map((g, i) =>
    createGuest({
      id: fixedId(ID_PREFIX.GUEST, i + 1),
      eventId: event.id,
      firstName: `Guest${i + 1}`,
      lastName: 'Test',
      familyId: g.family !== null && g.family !== undefined ? families[g.family].id : null,
      rsvpStatus: g.rsvp ?? CONFIRMED,
      requiresWheelchair: Boolean(g.wc),
      requiresWarmSeating: Boolean(g.warm),
      preferredZone: g.pref ?? null,
      createdAt: FIXED_TIME,
      updatedAt: FIXED_TIME,
    }),
  );
  const relationships = [];
  for (const [a, b] of spec.conflicts ?? []) {
    relationships.push(
      createRelationship({ eventId: event.id, guestIdA: guests[a].id, guestIdB: guests[b].id, type: RELATION_TYPE.CONFLICT, createdAt: FIXED_TIME }),
    );
  }
  for (const [a, b, p] of spec.friends ?? []) {
    relationships.push(
      createRelationship({
        eventId: event.id,
        guestIdA: guests[a].id,
        guestIdB: guests[b].id,
        type: RELATION_TYPE.FRIEND,
        priority: p ?? 1,
        createdAt: FIXED_TIME,
      }),
    );
  }
  return {
    snapshot: { event, families, guests, tables, relationships },
    guestIds: guests.map((g) => g.id),
    tableIds: tables.map((t) => t.id),
    familyIds: families.map((f) => f.id),
  };
}

/**
 * Create a SeatAssignment for tests.
 * @param {{ eventId: string, guestId: string, table: object, seatNumber: number, isLocked?: boolean, planId?: string }} input
 */
export function makeAssignment({ eventId, guestId, table, seatNumber, isLocked = false, planId = fixedId(ID_PREFIX.PLAN, 1) }) {
  return createSeatAssignment({
    planId,
    eventId,
    guestId,
    tableId: table.id,
    seatNumber,
    slotType: deriveSlotType(seatNumber, table.wheelchairSlots),
    isLocked,
    updatedAt: FIXED_TIME,
  });
}

/**
 * Build a plan from `placement` (spec guest index -> spec table index, or explicit `[table, seat]`).
 * Seats are auto-assigned when omitted: wheelchair users take wheelchair seats first, others take
 * standard seats first. `locked` lists spec guest indices to lock.
 * @param {ReturnType<typeof buildScenario>} scenario
 * @param {Record<number, number|[number, number]>} placement
 * @param {{ locked?: Array<number> }} [options]
 */
export function planFromPlacement(scenario, placement, { locked = [] } = {}) {
  const { snapshot } = scenario;
  const lockedSet = new Set(locked);
  const used = snapshot.tables.map(() => new Set());
  const entries = Object.entries(placement).map(([g, p]) => [Number(g), p]);
  const seatOf = new Map();
  for (const [g, p] of entries) {
    if (Array.isArray(p)) {
      seatOf.set(g, p[1]);
      used[p[0]].add(p[1]);
    }
  }
  const pick = (t, wantWheelchair) => {
    const table = snapshot.tables[t];
    const order = [];
    for (let s = 1; s <= table.capacity; s++) order.push(s);
    const isWc = (s) => deriveSlotType(s, table.wheelchairSlots) === SLOT_TYPE.WHEELCHAIR;
    order.sort((a, b) => (wantWheelchair ? Number(isWc(b)) - Number(isWc(a)) : Number(isWc(a)) - Number(isWc(b))) || a - b);
    const s = order.find((x) => !used[t].has(x));
    if (s === undefined) throw new Error(`No free seat at table ${t}`);
    used[t].add(s);
    return s;
  };
  // Wheelchair users first so they get wheelchair seats.
  const ordered = [...entries].sort(
    (x, y) => Number(snapshot.guests[y[0]].requiresWheelchair) - Number(snapshot.guests[x[0]].requiresWheelchair) || x[0] - y[0],
  );
  for (const [g, p] of ordered) {
    if (Array.isArray(p)) continue;
    seatOf.set(g, pick(p, snapshot.guests[g].requiresWheelchair));
  }
  return entries.map(([g, p]) => {
    const t = Array.isArray(p) ? p[0] : p;
    return makeAssignment({
      eventId: snapshot.event.id,
      guestId: snapshot.guests[g].id,
      table: snapshot.tables[t],
      seatNumber: seatOf.get(g),
      isLocked: lockedSet.has(g),
    });
  });
}

/**
 * Deterministic in-place Fisher–Yates shuffle with a tiny LCG (test-only).
 * @template T
 * @param {Array<T>} array
 * @param {number} seed
 * @returns {Array<T>}
 */
export function shuffled(array, seed) {
  const copy = [...array];
  let s = seed >>> 0;
  for (let i = copy.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** Small budget for fast tests (overrides the defaults; FULL and INCREMENTAL). */
export const FAST_BUDGET = Object.freeze({
  restarts: 2,
  iterationsPerRestart: 3000,
  incrementalIterations: 2000,
  plateauIterations: 1500,
  maxRepairSteps: 2000,
});

/** Deterministic clock for deep-equality comparisons (timings become 0). */
export const frozenClock = () => 0;
