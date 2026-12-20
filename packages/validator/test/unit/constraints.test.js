import { describe, expect, it } from 'vitest';
import {
  HARD_CONSTRAINT_ID,
  RELATION_TYPE,
  RSVP_STATUS,
  SLOT_TYPE,
  TABLE_ZONE,
  VIOLATION_CODE,
} from '@shaadi/domain';
import {
  HARD_CONSTRAINTS,
  buildValidationContext,
  checkMoveAll,
  getHardConstraint,
} from '../../src/index.js';
import {
  makeTestAssignment,
  makeTestEvent,
  makeTestGuest,
  makeTestRelationship,
  makeTestTable,
} from '../helpers/builders.js';

describe('hard constraint registry (HC-01..HC-07)', () => {
  it('registers all 7 constraints in canonical order', () => {
    expect(HARD_CONSTRAINTS.map((h) => h.id)).toEqual([
      'HC-01',
      'HC-02',
      'HC-03',
      'HC-04',
      'HC-05',
      'HC-06',
      'HC-07',
    ]);
    expect(getHardConstraint(HARD_CONSTRAINT_ID.HC_03)?.codes).toEqual([
      VIOLATION_CODE.WHEELCHAIR_VIOLATION,
    ]);
  });

  it('evaluates HC-01 capacity pass and fail', () => {
    const e = makeTestEvent(1);
    const t = makeTestTable(e.id, 1, { capacity: 2, zone: TABLE_ZONE.NEUTRAL });
    const g1 = makeTestGuest(e.id, 1);
    const g2 = makeTestGuest(e.id, 2);
    const g3 = makeTestGuest(e.id, 3);

    const okCtx = buildValidationContext({
      snapshot: { event: e, families: [], tables: [t], guests: [g1, g2], relationships: [] },
      assignments: [
        makeTestAssignment({ eventId: e.id, guestId: g1.id, table: t, seatNumber: 1 }),
        makeTestAssignment({ eventId: e.id, guestId: g2.id, table: t, seatNumber: 2 }),
      ],
    });
    expect(getHardConstraint('HC-01').checkPlan(okCtx)).toEqual([]);

    const badCtx = buildValidationContext({
      snapshot: { event: e, families: [], tables: [t], guests: [g1, g2, g3], relationships: [] },
      assignments: [
        makeTestAssignment({ eventId: e.id, guestId: g1.id, table: t, seatNumber: 1 }),
        makeTestAssignment({ eventId: e.id, guestId: g2.id, table: t, seatNumber: 2 }),
        makeTestAssignment({ eventId: e.id, guestId: g3.id, table: t, seatNumber: 3 }),
      ],
    });
    const violations = getHardConstraint('HC-01').checkPlan(badCtx);
    expect(violations).toHaveLength(1);
    expect(violations[0].code).toBe(VIOLATION_CODE.CAPACITY_EXCEEDED);
    expect(violations[0].tableId).toBe(t.id);
    expect(violations[0].guestIds).toEqual([g1.id, g2.id, g3.id]);
  });

  it('evaluates HC-02 conflicts pass and fail', () => {
    const e = makeTestEvent(2);
    const t1 = makeTestTable(e.id, 1, { capacity: 4 });
    const t2 = makeTestTable(e.id, 2, { capacity: 4 });
    const g1 = makeTestGuest(e.id, 1);
    const g2 = makeTestGuest(e.id, 2);
    const rel = makeTestRelationship(e.id, g1.id, g2.id, RELATION_TYPE.CONFLICT);

    const okCtx = buildValidationContext({
      snapshot: { event: e, families: [], tables: [t1, t2], guests: [g1, g2], relationships: [rel] },
      assignments: [
        makeTestAssignment({ eventId: e.id, guestId: g1.id, table: t1, seatNumber: 1 }),
        makeTestAssignment({ eventId: e.id, guestId: g2.id, table: t2, seatNumber: 1 }),
      ],
    });
    expect(getHardConstraint('HC-02').checkPlan(okCtx)).toEqual([]);

    const badCtx = buildValidationContext({
      snapshot: { event: e, families: [], tables: [t1, t2], guests: [g1, g2], relationships: [rel] },
      assignments: [
        makeTestAssignment({ eventId: e.id, guestId: g1.id, table: t1, seatNumber: 1 }),
        makeTestAssignment({ eventId: e.id, guestId: g2.id, table: t1, seatNumber: 2 }),
      ],
    });
    const v = getHardConstraint('HC-02').checkPlan(badCtx);
    expect(v).toHaveLength(1);
    expect(v[0].code).toBe(VIOLATION_CODE.CONFLICT_SAME_TABLE);
    expect(v[0].guestIds).toEqual([g1.id, g2.id]);
    expect(v[0].tableId).toBe(t1.id);
  });

  it('evaluates HC-03 wheelchair rules (including ADR-006 non-wheelchair guest in wheelchair slot)', () => {
    const e = makeTestEvent(3);
    const t = makeTestTable(e.id, 1, { capacity: 4, wheelchairSlots: 1, zone: TABLE_ZONE.WARM });
    const wcGuest = makeTestGuest(e.id, 1, { requiresWheelchair: true, requiresWarmSeating: true });
    const stdGuest = makeTestGuest(e.id, 2, { requiresWheelchair: false });

    // Non-wheelchair guest in wheelchair slot 1 passes HC-03 when wheelchair user isn't displaced;
    // wheelchair guest in slot 1 passes HC-03 & HC-04.
    const okCtx = buildValidationContext({
      snapshot: { event: e, families: [], tables: [t], guests: [wcGuest, stdGuest], relationships: [] },
      assignments: [
        makeTestAssignment({ eventId: e.id, guestId: wcGuest.id, table: t, seatNumber: 1 }),
        makeTestAssignment({ eventId: e.id, guestId: stdGuest.id, table: t, seatNumber: 2 }),
      ],
    });
    expect(getHardConstraint('HC-03').checkPlan(okCtx)).toEqual([]);
    expect(getHardConstraint('HC-04').checkPlan(okCtx)).toEqual([]);

    // Swapped seats: wheelchair guest in standard seat 2 -> WHEELCHAIR_VIOLATION, stdGuest in seat 1 -> allowed
    const badCtx = buildValidationContext({
      snapshot: { event: e, families: [], tables: [t], guests: [wcGuest, stdGuest], relationships: [] },
      assignments: [
        makeTestAssignment({ eventId: e.id, guestId: wcGuest.id, table: t, seatNumber: 2 }),
        makeTestAssignment({ eventId: e.id, guestId: stdGuest.id, table: t, seatNumber: 1 }),
      ],
    });
    const v = getHardConstraint('HC-03').checkPlan(badCtx);
    expect(v).toHaveLength(1);
    expect(v[0].code).toBe(VIOLATION_CODE.WHEELCHAIR_VIOLATION);
    expect(v[0].guestIds).toEqual([wcGuest.id]);
    expect(v[0].seatNumber).toBe(2);
  });

  it('evaluates HC-04 warm seating, HC-05 completeness/duplicates, and HC-06 non-confirmed', () => {
    const e = makeTestEvent(4);
    const warmTable = makeTestTable(e.id, 1, { capacity: 4, zone: TABLE_ZONE.WARM });
    const draftTable = makeTestTable(e.id, 2, { capacity: 4, zone: TABLE_ZONE.DRAFT_PRONE });

    const gWarm = makeTestGuest(e.id, 1, { requiresWarmSeating: true });
    const gMissing = makeTestGuest(e.id, 2);
    const gDup = makeTestGuest(e.id, 3);
    const gPending = makeTestGuest(e.id, 4, { rsvpStatus: RSVP_STATUS.PENDING });
    const gDeclined = makeTestGuest(e.id, 5, { rsvpStatus: RSVP_STATUS.DECLINED });

    const ctx = buildValidationContext({
      snapshot: {
        event: e,
        families: [],
        tables: [warmTable, draftTable],
        guests: [gWarm, gMissing, gDup, gPending, gDeclined],
        relationships: [],
      },
      assignments: [
        makeTestAssignment({ eventId: e.id, guestId: gWarm.id, table: draftTable, seatNumber: 1 }),
        makeTestAssignment({ eventId: e.id, guestId: gDup.id, table: warmTable, seatNumber: 1 }),
        makeTestAssignment({ eventId: e.id, guestId: gDup.id, table: draftTable, seatNumber: 2 }),
        makeTestAssignment({ eventId: e.id, guestId: gPending.id, table: warmTable, seatNumber: 2 }),
        makeTestAssignment({ eventId: e.id, guestId: gDeclined.id, table: warmTable, seatNumber: 3 }),
      ],
    });

    const hc04 = getHardConstraint('HC-04').checkPlan(ctx);
    expect(hc04).toHaveLength(1);
    expect(hc04[0].code).toBe(VIOLATION_CODE.WARM_SEATING_VIOLATION);

    const hc05 = getHardConstraint('HC-05').checkPlan(ctx);
    expect(hc05.map((v) => v.code).sort()).toEqual([
      VIOLATION_CODE.DUPLICATE_GUEST_ASSIGNMENT,
      VIOLATION_CODE.UNSEATED_CONFIRMED_GUEST,
    ]);

    const hc06 = getHardConstraint('HC-06').checkPlan(ctx);
    expect(hc06).toHaveLength(2);
    expect(hc06.every((v) => v.code === VIOLATION_CODE.NON_CONFIRMED_GUEST_SEATED)).toBe(true);
  });

  it('evaluates all four HC-07 codes (UNKNOWN_REFERENCE, INVALID_SEAT_NUMBER, SLOT_TYPE_MISMATCH, DUPLICATE_SEAT_SLOT)', () => {
    const e = makeTestEvent(5);
    const t = makeTestTable(e.id, 1, { capacity: 4, wheelchairSlots: 1 });
    const g1 = makeTestGuest(e.id, 1);
    const g2 = makeTestGuest(e.id, 2);
    const g3 = makeTestGuest(e.id, 3);
    const g4 = makeTestGuest(e.id, 4);

    const ctx = buildValidationContext({
      snapshot: { event: e, families: [], tables: [t], guests: [g1, g2, g3, g4], relationships: [] },
      assignments: [
        null, // malformed -> UNKNOWN_REFERENCE
        makeTestAssignment({ eventId: e.id, guestId: 'gst_unknown', table: t, seatNumber: 1 }), // UNKNOWN_REFERENCE
        makeTestAssignment({ eventId: e.id, guestId: g1.id, table: t, seatNumber: 0 }), // INVALID_SEAT_NUMBER
        makeTestAssignment({ eventId: e.id, guestId: g2.id, table: t, seatNumber: 2.5 }), // INVALID_SEAT_NUMBER
        makeTestAssignment({ eventId: e.id, guestId: g3.id, table: t, seatNumber: 1, slotType: SLOT_TYPE.STANDARD }), // SLOT_TYPE_MISMATCH
        makeTestAssignment({ eventId: e.id, guestId: g4.id, table: t, seatNumber: 1, slotType: SLOT_TYPE.WHEELCHAIR }), // shares seat 1 -> DUPLICATE_SEAT_SLOT
      ],
    });

    const codes = getHardConstraint('HC-07').checkPlan(ctx).map((v) => v.code);
    expect(codes).toContain(VIOLATION_CODE.UNKNOWN_REFERENCE);
    expect(codes).toContain(VIOLATION_CODE.INVALID_SEAT_NUMBER);
    expect(codes).toContain(VIOLATION_CODE.SLOT_TYPE_MISMATCH);
    expect(codes).toContain(VIOLATION_CODE.DUPLICATE_SEAT_SLOT);
  });

  it('supports checkMoveAll for table-level optimizer moves (HC-01..HC-04)', () => {
    const e = makeTestEvent(6);
    const draftTable = makeTestTable(e.id, 1, { capacity: 2, wheelchairSlots: 1, zone: TABLE_ZONE.DRAFT_PRONE });
    const gMover = makeTestGuest(e.id, 1, { requiresWheelchair: true, requiresWarmSeating: true });
    const gOcc1 = makeTestGuest(e.id, 2, { requiresWheelchair: true });
    const gOcc2 = makeTestGuest(e.id, 3);
    const rel = makeTestRelationship(e.id, gMover.id, gOcc2.id, RELATION_TYPE.CONFLICT);

    const ctx = buildValidationContext({
      snapshot: {
        event: e,
        families: [],
        tables: [draftTable],
        guests: [gMover, gOcc1, gOcc2],
        relationships: [rel],
      },
      assignments: [],
    });

    const violations = checkMoveAll(ctx, {
      guestId: gMover.id,
      toTableId: draftTable.id,
      tableGuestIds: [gOcc1.id, gOcc2.id],
    });
    expect(violations.map((v) => v.constraintId)).toEqual(['HC-01', 'HC-02', 'HC-03', 'HC-04']);
  });

  it('checkMoveAll respects wheelchair seats taken by locks and accepts only WARM tables for warm guests', () => {
    const e = makeTestEvent(7);
    const neutral = makeTestTable(e.id, 1, { capacity: 4, wheelchairSlots: 2, zone: TABLE_ZONE.NEUTRAL });
    const warm = makeTestTable(e.id, 2, { capacity: 4, zone: TABLE_ZONE.WARM });
    const wheelchairGuest = makeTestGuest(e.id, 1, { requiresWheelchair: true });
    const warmGuest = makeTestGuest(e.id, 2, { requiresWarmSeating: true });
    const ctx = buildValidationContext({
      snapshot: { event: e, families: [], tables: [neutral, warm], guests: [wheelchairGuest, warmGuest], relationships: [] },
      assignments: [],
    });
    const brokenBy = (guest, table, move = {}) =>
      checkMoveAll(ctx, { guestId: guest.id, toTableId: table.id, tableGuestIds: [], ...move }).map((v) => v.constraintId);

    expect(brokenBy(wheelchairGuest, neutral)).toEqual([]);
    expect(brokenBy(wheelchairGuest, neutral, { availableWheelchairSeats: 0 })).toEqual(['HC-03']);
    expect(brokenBy(warmGuest, warm)).toEqual([]);
    expect(brokenBy(warmGuest, neutral)).toEqual(['HC-04']);
  });
});
