import {
  DOMAIN_LIMITS,
  ID_PREFIX,
  RELATION_TYPE,
  RSVP_STATUS,
  TABLE_ZONE,
  createFamily,
  createGuest,
  createRelationship,
  createTable,
  createWeddingEvent,
  generateId,
} from '../../src/index.js';

/**
 * Helper to create deterministic fixed IDs for test fixtures.
 * @param {string} prefix
 * @param {number} index
 * @returns {string}
 */
function fixedId(prefix, index) {
  const bytes = new Uint8Array(10);
  bytes[8] = (index >> 8) & 0xff;
  bytes[9] = index & 0xff;
  return generateId(prefix, { timestampMs: 1_700_000_000_000 + index, randomBytes: bytes });
}

/**
 * Build reusable invalid fixtures covering IV-01..IV-06.
 */
export function buildInvalidInputFixtures() {
  const event = createWeddingEvent({
    id: fixedId(ID_PREFIX.EVENT, 1),
    ownerId: 'usr_fixture',
    name: 'Invalid Fixtures',
  });
  const fam = createFamily({ id: fixedId(ID_PREFIX.FAMILY, 1), eventId: event.id, name: 'Test Family' });
  const g1 = createGuest({ id: fixedId(ID_PREFIX.GUEST, 1), eventId: event.id, firstName: 'G1', familyId: fam.id });
  const g2 = createGuest({ id: fixedId(ID_PREFIX.GUEST, 2), eventId: event.id, firstName: 'G2', familyId: fam.id });
  const t1 = createTable({ id: fixedId(ID_PREFIX.TABLE, 1), eventId: event.id, label: 'T1', capacity: 8, wheelchairSlots: 1, zone: TABLE_ZONE.WARM });

  return {
    iv01WheelchairExceedsCapacity: {
      event,
      families: [fam],
      guests: [g1, g2],
      tables: [{ ...t1, capacity: 4, wheelchairSlots: 5 }],
      relationships: [],
    },
    iv02DuplicatePair: {
      event,
      families: [fam],
      guests: [g1, g2],
      tables: [t1],
      relationships: [
        createRelationship({ eventId: event.id, guestIdA: g1.id, guestIdB: g2.id, type: RELATION_TYPE.CONFLICT }),
        createRelationship({ eventId: event.id, guestIdA: g2.id, guestIdB: g1.id, type: RELATION_TYPE.FRIEND, priority: 2 }),
      ],
    },
    iv03BadEnum: {
      event,
      families: [fam],
      guests: [{ ...g1, rsvpStatus: 'UNKNOWN' }],
      tables: [t1],
      relationships: [],
    },
    iv04MissingFamily: {
      event,
      families: [],
      guests: [g1],
      tables: [t1],
      relationships: [],
    },
    iv06TooManyGuests: {
      event,
      families: [],
      guests: Array.from({ length: DOMAIN_LIMITS.MAX_GUESTS_PER_EVENT + 1 }, (_, i) =>
        createGuest({ id: fixedId(ID_PREFIX.GUEST, i + 10), eventId: event.id, firstName: `Guest${i}` }),
      ),
      tables: [t1],
      relationships: [],
    },
  };
}

/**
 * Build reusable valid-input but infeasible-looking fixtures matching AC-02 and edge cases for M3.
 */
export function buildInfeasibleFixtures() {
  const mkEvent = (idx, name) =>
    createWeddingEvent({ id: fixedId(ID_PREFIX.EVENT, idx), ownerId: 'usr_fixture', name });

  // F1: 5 confirmed guests, 4 seats
  const f1Event = mkEvent(101, 'F1 Total Capacity Deficit');
  const f1Guests = Array.from({ length: 5 }, (_, i) =>
    createGuest({ id: fixedId(ID_PREFIX.GUEST, 100 + i), eventId: f1Event.id, firstName: `F1G${i}` }),
  );
  const f1Tables = [
    createTable({ id: fixedId(ID_PREFIX.TABLE, 101), eventId: f1Event.id, label: 'T1', capacity: 4, zone: TABLE_ZONE.WARM }),
  ];

  // F2: 12 confirmed wheelchair users, 8 wheelchair seats
  const f2Event = mkEvent(102, 'F2 Wheelchair Deficit');
  const f2Guests = Array.from({ length: 12 }, (_, i) =>
    createGuest({ id: fixedId(ID_PREFIX.GUEST, 200 + i), eventId: f2Event.id, firstName: `F2G${i}`, requiresWheelchair: true }),
  );
  const f2Tables = Array.from({ length: 4 }, (_, i) =>
    createTable({ id: fixedId(ID_PREFIX.TABLE, 200 + i), eventId: f2Event.id, label: `T${i + 1}`, capacity: 10, wheelchairSlots: 2, zone: TABLE_ZONE.NEUTRAL }),
  );

  // F3: 25 warm-required guests, 20 warm seats
  const f3Event = mkEvent(103, 'F3 Warm Deficit');
  const f3Guests = Array.from({ length: 25 }, (_, i) =>
    createGuest({ id: fixedId(ID_PREFIX.GUEST, 300 + i), eventId: f3Event.id, firstName: `F3G${i}`, requiresWarmSeating: true }),
  );
  const f3Tables = [
    createTable({ id: fixedId(ID_PREFIX.TABLE, 301), eventId: f3Event.id, label: 'W1', capacity: 10, zone: TABLE_ZONE.WARM }),
    createTable({ id: fixedId(ID_PREFIX.TABLE, 302), eventId: f3Event.id, label: 'W2', capacity: 10, zone: TABLE_ZONE.WARM }),
    createTable({ id: fixedId(ID_PREFIX.TABLE, 303), eventId: f3Event.id, label: 'N1', capacity: 20, zone: TABLE_ZONE.NEUTRAL }),
  ];

  // F4: 3 wheelchair+warm guests, 10 wheelchair seats total, only 2 at WARM tables
  const f4Event = mkEvent(104, 'F4 Warm Wheelchair Deficit');
  const f4Guests = Array.from({ length: 3 }, (_, i) =>
    createGuest({
      id: fixedId(ID_PREFIX.GUEST, 400 + i),
      eventId: f4Event.id,
      firstName: `F4G${i}`,
      requiresWheelchair: true,
      requiresWarmSeating: true,
    }),
  );
  const f4Tables = [
    createTable({ id: fixedId(ID_PREFIX.TABLE, 401), eventId: f4Event.id, label: 'W1', capacity: 10, wheelchairSlots: 2, zone: TABLE_ZONE.WARM }),
    createTable({ id: fixedId(ID_PREFIX.TABLE, 402), eventId: f4Event.id, label: 'N1', capacity: 10, wheelchairSlots: 8, zone: TABLE_ZONE.NEUTRAL }),
  ];

  // F5: warm seats including wheelchair overflow (5 warm-required + 4 wheelchair-only, 7 warm seats with 3 wc, 1 non-warm wc -> 5 + (4-1) = 8 > 7)
  const f5Event = mkEvent(105, 'F5 Warm Overflow Deficit');
  const f5Guests = [
    ...Array.from({ length: 5 }, (_, i) =>
      createGuest({ id: fixedId(ID_PREFIX.GUEST, 500 + i), eventId: f5Event.id, firstName: `Warm${i}`, requiresWarmSeating: true }),
    ),
    ...Array.from({ length: 4 }, (_, i) =>
      createGuest({ id: fixedId(ID_PREFIX.GUEST, 510 + i), eventId: f5Event.id, firstName: `WC${i}`, requiresWheelchair: true }),
    ),
  ];
  const f5Tables = [
    createTable({ id: fixedId(ID_PREFIX.TABLE, 501), eventId: f5Event.id, label: 'W1', capacity: 7, wheelchairSlots: 3, zone: TABLE_ZONE.WARM }),
    createTable({ id: fixedId(ID_PREFIX.TABLE, 502), eventId: f5Event.id, label: 'N1', capacity: 10, wheelchairSlots: 1, zone: TABLE_ZONE.NEUTRAL }),
  ];

  // F6: 3-guest conflict clique with 2 tables
  const f6Event = mkEvent(106, 'F6 Conflict Clique');
  const f6Guests = Array.from({ length: 3 }, (_, i) =>
    createGuest({ id: fixedId(ID_PREFIX.GUEST, 600 + i), eventId: f6Event.id, firstName: `Clique${i}` }),
  );
  const f6Tables = [
    createTable({ id: fixedId(ID_PREFIX.TABLE, 601), eventId: f6Event.id, label: 'T1', capacity: 10, zone: TABLE_ZONE.WARM }),
    createTable({ id: fixedId(ID_PREFIX.TABLE, 602), eventId: f6Event.id, label: 'T2', capacity: 10, zone: TABLE_ZONE.NEUTRAL }),
  ];
  const f6Relationships = [
    createRelationship({ eventId: f6Event.id, guestIdA: f6Guests[0].id, guestIdB: f6Guests[1].id, type: RELATION_TYPE.CONFLICT }),
    createRelationship({ eventId: f6Event.id, guestIdA: f6Guests[1].id, guestIdB: f6Guests[2].id, type: RELATION_TYPE.CONFLICT }),
    createRelationship({ eventId: f6Event.id, guestIdA: f6Guests[0].id, guestIdB: f6Guests[2].id, type: RELATION_TYPE.CONFLICT }),
  ];

  // Zero confirmed guests (edge case: valid empty plan)
  const zeroConfirmedEvent = mkEvent(107, 'Zero Confirmed');
  const zeroConfirmedGuests = [
    createGuest({ id: fixedId(ID_PREFIX.GUEST, 700), eventId: zeroConfirmedEvent.id, firstName: 'Pending', rsvpStatus: RSVP_STATUS.PENDING }),
  ];
  const zeroConfirmedTables = [
    createTable({ id: fixedId(ID_PREFIX.TABLE, 701), eventId: zeroConfirmedEvent.id, label: 'T1', capacity: 8, zone: TABLE_ZONE.NEUTRAL }),
  ];

  // Zero tables with confirmed guest (F1)
  const zeroTablesEvent = mkEvent(108, 'Zero Tables');
  const zeroTablesGuests = [
    createGuest({ id: fixedId(ID_PREFIX.GUEST, 800), eventId: zeroTablesEvent.id, firstName: 'Solo' }),
  ];

  return {
    f1TotalDeficit: { event: f1Event, families: [], guests: f1Guests, tables: f1Tables, relationships: [] },
    f2WheelchairDeficit: { event: f2Event, families: [], guests: f2Guests, tables: f2Tables, relationships: [] },
    f3WarmDeficit: { event: f3Event, families: [], guests: f3Guests, tables: f3Tables, relationships: [] },
    f4WarmWheelchairDeficit: { event: f4Event, families: [], guests: f4Guests, tables: f4Tables, relationships: [] },
    f5WarmOverflowDeficit: { event: f5Event, families: [], guests: f5Guests, tables: f5Tables, relationships: [] },
    f6ConflictClique: { event: f6Event, families: [], guests: f6Guests, tables: f6Tables, relationships: f6Relationships },
    zeroConfirmed: { event: zeroConfirmedEvent, families: [], guests: zeroConfirmedGuests, tables: zeroConfirmedTables, relationships: [] },
    zeroTables: { event: zeroTablesEvent, families: [], guests: zeroTablesGuests, tables: [], relationships: [] },
  };
}
