import {
  ID_PREFIX,
  createFamily,
  createGuest,
  createRelationship,
  createSeatAssignment,
  createTable,
  createWeddingEvent,
  deriveSlotType,
  generateId,
} from '@shaadi/domain';

const FIXED_TIME = '2026-12-18T00:00:00.000Z';

/**
 * Deterministic ID generator for validator test fixtures.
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
 * Create a base event snapshot builder.
 */
export function makeTestEvent(index = 1, name = 'Validator Test Event') {
  return createWeddingEvent({
    id: fixedId(ID_PREFIX.EVENT, index),
    ownerId: 'usr_test',
    name,
    createdAt: FIXED_TIME,
    updatedAt: FIXED_TIME,
  });
}

export function makeTestTable(eventId, index, overrides = {}) {
  return createTable({
    id: fixedId(ID_PREFIX.TABLE, index),
    eventId,
    label: `Table ${index}`,
    createdAt: FIXED_TIME,
    updatedAt: FIXED_TIME,
    ...overrides,
  });
}

export function makeTestFamily(eventId, index, overrides = {}) {
  return createFamily({
    id: fixedId(ID_PREFIX.FAMILY, index),
    eventId,
    name: `Family ${index}`,
    createdAt: FIXED_TIME,
    updatedAt: FIXED_TIME,
    ...overrides,
  });
}

export function makeTestGuest(eventId, index, overrides = {}) {
  return createGuest({
    id: fixedId(ID_PREFIX.GUEST, index),
    eventId,
    firstName: `Guest${index}`,
    lastName: 'Test',
    createdAt: FIXED_TIME,
    updatedAt: FIXED_TIME,
    ...overrides,
  });
}

export function makeTestRelationship(eventId, guestIdA, guestIdB, type, priority = null) {
  return createRelationship({
    eventId,
    guestIdA,
    guestIdB,
    type,
    priority,
    createdAt: FIXED_TIME,
  });
}

export function makeTestAssignment({
  planId = fixedId(ID_PREFIX.PLAN, 1),
  eventId,
  guestId,
  table,
  seatNumber,
  slotType,
  isLocked = false,
}) {
  return createSeatAssignment({
    planId,
    eventId,
    guestId,
    tableId: table.id,
    seatNumber,
    slotType: slotType ?? deriveSlotType(seatNumber, table.wheelchairSlots),
    isLocked,
    updatedAt: FIXED_TIME,
  });
}
