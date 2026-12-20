import { describe, expect, it } from 'vitest';
import {
  HARD_CONSTRAINT_ID,
  OPTIMIZATION_MODE,
  RELATION_TYPE,
  TABLE_ZONE,
  VIOLATION_CODE,
} from '@shaadi/domain';
import { checkFeasibility, scorePlan, validatePlan } from '../../src/index.js';
import {
  makeTestAssignment,
  makeTestEvent,
  makeTestFamily,
  makeTestGuest,
  makeTestRelationship,
  makeTestTable,
} from '../helpers/builders.js';

describe('validatePlan', () => {
  it('returns isValid=true, zero violationCounts, and scoreBreakdown on a valid plan', () => {
    const e = makeTestEvent(1);
    const fam = makeTestFamily(e.id, 1);
    const tWarm = makeTestTable(e.id, 1, { capacity: 4, wheelchairSlots: 1, zone: TABLE_ZONE.WARM });
    const tNeu = makeTestTable(e.id, 2, { capacity: 4, wheelchairSlots: 0, zone: TABLE_ZONE.NEUTRAL });

    const g1 = makeTestGuest(e.id, 1, { familyId: fam.id, requiresWheelchair: true, requiresWarmSeating: true });
    const g2 = makeTestGuest(e.id, 2, { familyId: fam.id, preferredZone: TABLE_ZONE.WARM });
    const g3 = makeTestGuest(e.id, 3);
    const rel = makeTestRelationship(e.id, g1.id, g3.id, RELATION_TYPE.CONFLICT);

    const assignments = [
      makeTestAssignment({ eventId: e.id, guestId: g1.id, table: tWarm, seatNumber: 1 }),
      makeTestAssignment({ eventId: e.id, guestId: g2.id, table: tWarm, seatNumber: 2 }),
      makeTestAssignment({ eventId: e.id, guestId: g3.id, table: tNeu, seatNumber: 1 }),
    ];

    const res = validatePlan({
      snapshot: { event: e, families: [fam], tables: [tWarm, tNeu], guests: [g1, g2, g3], relationships: [rel] },
      assignments,
    });

    expect(res.isValid).toBe(true);
    expect(res.violations).toEqual([]);
    expect(res.violationCounts).toEqual({
      'HC-01': 0,
      'HC-02': 0,
      'HC-03': 0,
      'HC-04': 0,
      'HC-05': 0,
      'HC-06': 0,
      'HC-07': 0,
    });
    expect(res.scoreBreakdown.components['SP-01']).toBe(1);
    expect(res.scoreBreakdown.components['SP-03']).toBe(1);
    expect(res.scoreBreakdown.total).toBeGreaterThan(0);
    expect(res.scoreBreakdown.total).toBeLessThanOrEqual(100);
  });

  it('detects multiple simultaneous violations in deterministic HC-01..HC-07 order and still computes scoreBreakdown', () => {
    const e = makeTestEvent(2);
    const tDraft = makeTestTable(e.id, 1, { capacity: 1, wheelchairSlots: 0, zone: TABLE_ZONE.DRAFT_PRONE });
    const g1 = makeTestGuest(e.id, 1, { requiresWheelchair: true, requiresWarmSeating: true });
    const g2 = makeTestGuest(e.id, 2);
    const gUnseated = makeTestGuest(e.id, 3);
    const conflict = makeTestRelationship(e.id, g1.id, g2.id, RELATION_TYPE.CONFLICT);

    const assignments = [
      makeTestAssignment({ eventId: e.id, guestId: g1.id, table: tDraft, seatNumber: 1 }),
      makeTestAssignment({ eventId: e.id, guestId: g2.id, table: tDraft, seatNumber: 1 }),
    ];

    const res = validatePlan({
      snapshot: {
        event: e,
        families: [],
        tables: [tDraft],
        guests: [g1, g2, gUnseated],
        relationships: [conflict],
      },
      assignments,
    });

    expect(res.isValid).toBe(false);
    expect(res.violations.map((v) => v.constraintId)).toEqual([
      HARD_CONSTRAINT_ID.HC_01,
      HARD_CONSTRAINT_ID.HC_02,
      HARD_CONSTRAINT_ID.HC_03,
      HARD_CONSTRAINT_ID.HC_04,
      HARD_CONSTRAINT_ID.HC_05,
      HARD_CONSTRAINT_ID.HC_07,
    ]);
    expect(res.violations.map((v) => v.code)).toEqual([
      VIOLATION_CODE.CAPACITY_EXCEEDED,
      VIOLATION_CODE.CONFLICT_SAME_TABLE,
      VIOLATION_CODE.WHEELCHAIR_VIOLATION,
      VIOLATION_CODE.WARM_SEATING_VIOLATION,
      VIOLATION_CODE.UNSEATED_CONFIRMED_GUEST,
      VIOLATION_CODE.DUPLICATE_SEAT_SLOT,
    ]);
    expect(res.scoreBreakdown).toBeDefined();
    expect(typeof res.scoreBreakdown.total).toBe('number');
  });

  it('ignores a null entry in the baseline instead of crashing, like every other malformed entry', () => {
    const e = makeTestEvent(3);
    const table = makeTestTable(e.id, 1, { capacity: 4 });
    const guests = [makeTestGuest(e.id, 1), makeTestGuest(e.id, 2)];
    const snapshot = { event: e, families: [], tables: [table], guests, relationships: [] };
    const seat = (guest, seatNumber) => makeTestAssignment({ eventId: e.id, guestId: guest.id, table, seatNumber, isLocked: true });
    const assignments = [seat(guests[0], 1), seat(guests[1], 2)];
    const baseline = [seat(guests[0], 1), seat(guests[1], 3)];

    const plan = { snapshot, assignments, mode: OPTIMIZATION_MODE.INCREMENTAL };
    const expectedPlan = validatePlan({ ...plan, baselineAssignments: baseline });
    const expectedFeasibility = checkFeasibility({ snapshot, baselineAssignments: baseline });
    expect(expectedPlan.scoreBreakdown.components['SP-05']).toBeCloseTo(0.925, 12);
    expect(expectedFeasibility.stats.lockedCount).toBe(2);

    for (const hole of [null, undefined, {}]) {
      const baselineAssignments = [hole, ...baseline];
      expect(validatePlan({ ...plan, baselineAssignments })).toEqual(expectedPlan);
      expect(validatePlan({ ...plan, snapshot: { ...snapshot, baselineAssignments } })).toEqual(expectedPlan);
      expect(scorePlan({ ...plan, baselineAssignments })).toEqual(expectedPlan.scoreBreakdown);
      expect(checkFeasibility({ snapshot, baselineAssignments })).toEqual(expectedFeasibility);
      expect(checkFeasibility({ snapshot: { ...snapshot, baselineAssignments } })).toEqual(expectedFeasibility);
    }
  });
});
