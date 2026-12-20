import { describe, expect, it } from 'vitest';
import {
  AuthorizationError,
  ConflictError,
  EVENT_STATUS,
  EXPLANATION_TAG,
  FAMILY_SIDE,
  FRIEND_PRIORITY,
  HISTORY_ACTION,
  ID_PREFIX,
  IMPORT_STATUS,
  InputValidationError,
  InternalInvariantError,
  JOB_STATUS,
  NotFoundError,
  OPTIMIZATION_MODE,
  PLAN_STATUS,
  RELATION_TYPE,
  RSVP_STATUS,
  SLOT_TYPE,
  TABLE_SHAPE,
  TABLE_ZONE,
  VIP_TIER,
  createFamily,
  createGuest,
  createHistoryEntry,
  createImportJob,
  createOptimizationJob,
  createRelationship,
  createSeatAssignment,
  createSeatingPlan,
  createTable,
  createWeddingEvent,
  deriveSlotType,
  generateId,
  getTableSeatSlots,
  isValidEntityId,
  normalizeGuestPair,
} from '../src/index.js';

describe('domain model factories and errors', () => {
  it('creates WeddingEvent with canonical defaults', () => {
    const event = createWeddingEvent({ ownerId: 'sub_123', name: 'Ananya & Kabir Wedding' });
    expect(isValidEntityId(event.id, ID_PREFIX.EVENT)).toBe(true);
    expect(event.status).toBe(EVENT_STATUS.ACTIVE);
    expect(event.dataVersion).toBe(1);
    expect(event.planCounter).toBe(0);
    expect(event.defaultTableCapacity).toBe(10);
    expect(event.optimizerDefaults.weights.FULL['SP-01']).toBe(40);
  });

  it('creates Family, Guest, and Table entities with defaults', () => {
    const eventId = generateId(ID_PREFIX.EVENT);
    const family = createFamily({ eventId, name: 'Sharma Family' });
    expect(isValidEntityId(family.id, ID_PREFIX.FAMILY)).toBe(true);
    expect(family.side).toBe(FAMILY_SIDE.MUTUAL);

    const guest = createGuest({ eventId, firstName: 'Dadi', familyId: family.id, requiresWarmSeating: true });
    expect(isValidEntityId(guest.id, ID_PREFIX.GUEST)).toBe(true);
    expect(guest.rsvpStatus).toBe(RSVP_STATUS.CONFIRMED);
    expect(guest.vipTier).toBe(VIP_TIER.NONE);
    expect(guest.requiresWheelchair).toBe(false);
    expect(guest.requiresWarmSeating).toBe(true);

    const table = createTable({ eventId, label: 'Table 01', capacity: 10, wheelchairSlots: 2, zone: TABLE_ZONE.WARM });
    expect(isValidEntityId(table.id, ID_PREFIX.TABLE)).toBe(true);
    expect(table.shape).toBe(TABLE_SHAPE.ROUND);
    expect(deriveSlotType(1, 2)).toBe(SLOT_TYPE.WHEELCHAIR);
    expect(deriveSlotType(2, 2)).toBe(SLOT_TYPE.WHEELCHAIR);
    expect(deriveSlotType(3, 2)).toBe(SLOT_TYPE.STANDARD);

    const slots = getTableSeatSlots({ capacity: 4, wheelchairSlots: 2 });
    expect(slots).toEqual([
      { seatNumber: 1, slotType: 'WHEELCHAIR' },
      { seatNumber: 2, slotType: 'WHEELCHAIR' },
      { seatNumber: 3, slotType: 'STANDARD' },
      { seatNumber: 4, slotType: 'STANDARD' },
    ]);
  });

  it('normalizes Relationship endpoints and sets priority appropriately', () => {
    const eventId = generateId(ID_PREFIX.EVENT);
    const g1 = generateId(ID_PREFIX.GUEST, { timestampMs: 1_700_000_000_000, randomBytes: new Uint8Array(10).fill(1) });
    const g2 = generateId(ID_PREFIX.GUEST, { timestampMs: 1_700_000_001_000, randomBytes: new Uint8Array(10).fill(2) });

    expect(normalizeGuestPair(g2, g1)).toEqual([g1, g2]);

    const conflict = createRelationship({
      eventId,
      guestIdA: g2,
      guestIdB: g1,
      type: RELATION_TYPE.CONFLICT,
      priority: 3, // should be forced to null for CONFLICT
    });
    expect(conflict.guestIdA).toBe(g1);
    expect(conflict.guestIdB).toBe(g2);
    expect(conflict.priority).toBeNull();
    expect(conflict.id).toBe(`rel_${g1}__${g2}`);

    const friend = createRelationship({
      eventId,
      guestIdA: g2,
      guestIdB: g1,
      type: RELATION_TYPE.FRIEND,
    });
    expect(friend.priority).toBe(FRIEND_PRIORITY.NORMAL);
  });

  it('gives a Relationship the version and timestamps of an editable entity (ADR-016)', () => {
    const pair = { eventId: generateId(ID_PREFIX.EVENT), guestIdA: generateId(ID_PREFIX.GUEST), guestIdB: generateId(ID_PREFIX.GUEST), type: RELATION_TYPE.FRIEND };
    const created = createRelationship({ ...pair, createdAt: '2026-12-18T00:00:00.000Z' });
    expect(created).toMatchObject({ version: 1, createdAt: '2026-12-18T00:00:00.000Z', updatedAt: '2026-12-18T00:00:00.000Z' });
    const edited = createRelationship({ ...created, version: 4, updatedAt: '2026-12-19T00:00:00.000Z' });
    expect(edited).toEqual({ ...created, version: 4, updatedAt: '2026-12-19T00:00:00.000Z' });
  });

  it('creates SeatingPlan, SeatAssignment, OptimizationJob, ImportJob, and HistoryEntry', () => {
    const eventId = generateId(ID_PREFIX.EVENT);
    const job = createOptimizationJob({ eventId, ownerId: 'sub_123', mode: OPTIMIZATION_MODE.INCREMENTAL });
    expect(isValidEntityId(job.id, ID_PREFIX.JOB)).toBe(true);
    expect(job.status).toBe(JOB_STATUS.QUEUED);
    expect(job.options.weights['SP-05']).toBe(30);

    const plan = createSeatingPlan({ eventId, jobId: job.id });
    expect(plan.id).toBe(`pln_${job.id.slice(4)}`);
    expect(plan.status).toBe(PLAN_STATUS.STAGING);

    const assignment = createSeatAssignment({
      planId: plan.id,
      eventId,
      guestId: generateId(ID_PREFIX.GUEST),
      tableId: generateId(ID_PREFIX.TABLE),
      seatNumber: 1,
      slotType: SLOT_TYPE.WHEELCHAIR,
    });
    expect(assignment.isLocked).toBe(false);
    expect(assignment.explanations).toEqual([]);

    const imp = createImportJob({ eventId });
    expect(isValidEntityId(imp.id, ID_PREFIX.IMPORT)).toBe(true);
    expect(imp.status).toBe(IMPORT_STATUS.IN_PROGRESS);

    const hist = createHistoryEntry({
      eventId,
      planId: plan.id,
      actorId: 'SYSTEM_OPTIMIZER',
      action: HISTORY_ACTION.PLAN_GENERATED,
      summary: 'Generated plan #1',
    });
    expect(isValidEntityId(hist.id, ID_PREFIX.HISTORY)).toBe(true);
  });

  it('keeps [] as the default for explanations and copies a given list, including the generic fallback', () => {
    const base = {
      planId: generateId(ID_PREFIX.PLAN),
      eventId: generateId(ID_PREFIX.EVENT),
      guestId: generateId(ID_PREFIX.GUEST),
      tableId: generateId(ID_PREFIX.TABLE),
      seatNumber: 1,
    };
    // Plans stored before the fallback existed, and hand-made assignments, may have no explanation.
    expect(createSeatAssignment(base).explanations).toEqual([]);
    expect(createSeatAssignment({ ...base, explanations: [] }).explanations).toEqual([]);

    const given = [{ code: EXPLANATION_TAG.GENERAL_PLACEMENT, message: 'Any message.' }];
    const assignment = createSeatAssignment({ ...base, explanations: given });
    expect(assignment.explanations).toEqual([{ code: 'GENERAL_PLACEMENT', message: 'Any message.' }]);
    given.push({ code: EXPLANATION_TAG.FRIEND_GROUP, message: 'Added later.' });
    expect(assignment.explanations).toHaveLength(1);
  });

  it('copies the explanation summary, and uses null when there is none', () => {
    const base = { planId: 'p', eventId: 'e', guestId: 'g', tableId: 't', seatNumber: 1 };
    expect(createSeatAssignment({ ...base, explanationSummary: 'Seated with 1 friend at this table.' }).explanationSummary).toBe('Seated with 1 friend at this table.');
    expect(createSeatAssignment(base).explanationSummary).toBeNull();
    // Rebuilding a stored assignment loses nothing.
    const stored = createSeatAssignment({ ...base, explanations: [{ code: EXPLANATION_TAG.FRIEND_GROUP, message: 'M.' }], explanationSummary: 'M.', updatedAt: 'T' });
    expect(createSeatAssignment(stored)).toStrictEqual(stored);
  });

  it('keeps the data version of an OptimizationJob, which has none before its first check', () => {
    const job = createOptimizationJob({ eventId: 'e', ownerId: 'sub_123' });
    expect(job.inputDataVersion).toBeNull();
    expect(createOptimizationJob({ ...job, inputDataVersion: 7 })).toEqual({ ...job, inputDataVersion: 7 });
  });

  it('keeps the document hash of an ImportJob', () => {
    expect(createImportJob({ eventId: 'e' }).documentHash).toBeNull();
    expect(createImportJob({ eventId: 'e', documentHash: 'abc' }).documentHash).toBe('abc');
  });

  it('sets HTTP status codes and codes on domain error classes', () => {
    expect(new InputValidationError('bad').statusCode).toBe(422);
    expect(new ConflictError('dup', { code: 'DUPLICATE' }).statusCode).toBe(409);
    expect(new NotFoundError('missing').statusCode).toBe(404);
    expect(new AuthorizationError('no').statusCode).toBe(403);
    expect(new InternalInvariantError('bug').statusCode).toBe(500);
  });
});
