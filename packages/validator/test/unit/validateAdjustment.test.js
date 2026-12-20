import { describe, expect, it } from 'vitest';
import {
  ADJUSTMENT_TYPE,
  RELATION_TYPE,
  SLOT_TYPE,
  TABLE_ZONE,
  VIOLATION_CODE,
} from '@shaadi/domain';
import { validateAdjustment } from '../../src/index.js';
import {
  makeTestAssignment,
  makeTestEvent,
  makeTestGuest,
  makeTestRelationship,
  makeTestTable,
} from '../helpers/builders.js';

describe('validateAdjustment', () => {
  function setupScenario() {
    const e = makeTestEvent(1);
    const tWarm = makeTestTable(e.id, 1, { capacity: 2, wheelchairSlots: 1, zone: TABLE_ZONE.WARM });
    const tNeu = makeTestTable(e.id, 2, { capacity: 2, wheelchairSlots: 0, zone: TABLE_ZONE.NEUTRAL });
    const g1 = makeTestGuest(e.id, 1, { requiresWheelchair: true, requiresWarmSeating: true });
    const g2 = makeTestGuest(e.id, 2);
    const g3 = makeTestGuest(e.id, 3);
    const rel = makeTestRelationship(e.id, g2.id, g3.id, RELATION_TYPE.CONFLICT);
    const snapshot = {
      event: e,
      families: [],
      tables: [tWarm, tNeu],
      guests: [g1, g2, g3],
      relationships: [rel],
    };
    const assignments = [
      makeTestAssignment({ eventId: e.id, guestId: g1.id, table: tWarm, seatNumber: 1 }),
      makeTestAssignment({ eventId: e.id, guestId: g2.id, table: tWarm, seatNumber: 2 }),
      makeTestAssignment({ eventId: e.id, guestId: g3.id, table: tNeu, seatNumber: 1 }),
    ];
    return { snapshot, assignments, tWarm, tNeu, g1, g2, g3 };
  }

  it('validates a legal MOVE without mutating input arrays and updates slotType', () => {
    const { snapshot, assignments, tNeu, g3 } = setupScenario();
    const originalCopy = JSON.parse(JSON.stringify(assignments));

    const res = validateAdjustment({
      snapshot,
      assignments,
      adjustment: {
        type: ADJUSTMENT_TYPE.MOVE,
        guestId: g3.id,
        toTableId: tNeu.id,
        toSeatNumber: 2,
      },
    });

    expect(res.isValid).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.violations).toEqual([]);
    expect(res.introducedViolations).toEqual([]);
    expect(res.affectedTableIds).toEqual([tNeu.id]);
    expect(res.assignments.find((a) => a.guestId === g3.id)?.seatNumber).toBe(2);
    expect(res.scoreBreakdown).not.toBeNull();
    expect(assignments).toEqual(originalCopy);
  });

  it('detects HC-01, HC-02, HC-03, HC-04, and HC-07 violations introduced by invalid MOVEs', () => {
    const { snapshot, assignments, tWarm, tNeu, g1, g2, g3 } = setupScenario();

    // Moving g3 onto tWarm seat 2 causes HC-01 (3 > 2), HC-02 (g2-g3 conflict), HC-07 (DUPLICATE_SEAT_SLOT)
    const multiBad = validateAdjustment({
      snapshot,
      assignments,
      adjustment: { type: ADJUSTMENT_TYPE.MOVE, guestId: g3.id, toTableId: tWarm.id, toSeatNumber: 2 },
    });
    expect(multiBad.isValid).toBe(false);
    expect(multiBad.introducedViolations.map((v) => v.code)).toEqual([
      VIOLATION_CODE.CAPACITY_EXCEEDED,
      VIOLATION_CODE.CONFLICT_SAME_TABLE,
      VIOLATION_CODE.DUPLICATE_SEAT_SLOT,
    ]);

    // Moving g1 (wheelchair + warm) to tNeu seat 2 triggers HC-03 and HC-04
    const wcWarmBad = validateAdjustment({
      snapshot,
      assignments,
      adjustment: { type: ADJUSTMENT_TYPE.MOVE, guestId: g1.id, toTableId: tNeu.id, toSeatNumber: 2 },
    });
    expect(wcWarmBad.isValid).toBe(false);
    expect(wcWarmBad.introducedViolations.map((v) => v.code)).toEqual([
      VIOLATION_CODE.WHEELCHAIR_VIOLATION,
      VIOLATION_CODE.WARM_SEATING_VIOLATION,
    ]);

    // Moving g2 onto tWarm seat 1 (occupied by g1) flags DUPLICATE_SEAT_SLOT and derives WHEELCHAIR slotType
    const dupSeat = validateAdjustment({
      snapshot,
      assignments,
      adjustment: { type: ADJUSTMENT_TYPE.MOVE, guestId: g2.id, toTableId: tWarm.id, toSeatNumber: 1 },
    });
    expect(dupSeat.isValid).toBe(false);
    expect(dupSeat.violations.some((v) => v.code === VIOLATION_CODE.DUPLICATE_SEAT_SLOT)).toBe(true);
    expect(dupSeat.assignments.find((a) => a.guestId === g2.id)?.slotType).toBe(SLOT_TYPE.WHEELCHAIR);
  });

  it('supports SWAP (valid and invalid) and TOGGLE_LOCK, and blocks moves involving locks', () => {
    const { snapshot, assignments, tWarm, tNeu, g1, g2, g3 } = setupScenario();

    // Lock g1 first
    const lockedRes = validateAdjustment({
      snapshot,
      assignments,
      adjustment: { type: ADJUSTMENT_TYPE.TOGGLE_LOCK, guestId: g1.id },
    });
    expect(lockedRes.isValid).toBe(true);
    expect(lockedRes.assignments.find((a) => a.guestId === g1.id)?.isLocked).toBe(true);

    // Moving locked guest g1 is rejected with GUEST_LOCKED
    const moveLocked = validateAdjustment({
      snapshot,
      assignments: lockedRes.assignments,
      adjustment: { type: ADJUSTMENT_TYPE.MOVE, guestId: g1.id, toTableId: tNeu.id, toSeatNumber: 2 },
    });
    expect(moveLocked.isValid).toBe(false);
    expect(moveLocked.errors[0].code).toBe('GUEST_LOCKED');

    // Moving unlocked g2 onto g1's locked seat is rejected with SEAT_LOCKED
    const ontoLocked = validateAdjustment({
      snapshot,
      assignments: lockedRes.assignments,
      adjustment: { type: ADJUSTMENT_TYPE.MOVE, guestId: g2.id, toTableId: tWarm.id, toSeatNumber: 1 },
    });
    expect(ontoLocked.isValid).toBe(false);
    expect(ontoLocked.errors[0].code).toBe('SEAT_LOCKED');

    // Swapping unlocked g2 and g3 succeeds (g2 moves to tNeu seat 1, g3 moves to tWarm seat 2; no conflict since they swapped)
    const swapRes = validateAdjustment({
      snapshot,
      assignments: lockedRes.assignments,
      adjustment: { type: ADJUSTMENT_TYPE.SWAP, guestIdA: g2.id, guestIdB: g3.id },
    });
    expect(swapRes.isValid).toBe(true);
    expect(swapRes.affectedTableIds).toEqual([tWarm.id, tNeu.id].sort());
    expect(swapRes.assignments.find((a) => a.guestId === g2.id)?.tableId).toBe(tNeu.id);
    expect(swapRes.assignments.find((a) => a.guestId === g3.id)?.tableId).toBe(tWarm.id);

    // Swapping with locked g1 fails with GUEST_LOCKED
    const swapLocked = validateAdjustment({
      snapshot,
      assignments: lockedRes.assignments,
      adjustment: { type: ADJUSTMENT_TYPE.SWAP, guestIdA: g1.id, guestIdB: g2.id },
    });
    expect(swapLocked.isValid).toBe(false);
    expect(swapLocked.errors[0].code).toBe('GUEST_LOCKED');

    // ... also when the locked guest is named second
    const swapLockedSecond = validateAdjustment({
      snapshot,
      assignments: lockedRes.assignments,
      adjustment: { type: ADJUSTMENT_TYPE.SWAP, guestIdA: g2.id, guestIdB: g1.id },
    });
    expect(swapLockedSecond.isValid).toBe(false);
    expect(swapLockedSecond.errors.map((error) => [error.code, error.guestIds])).toEqual([['GUEST_LOCKED', [g1.id]]]);
  });

  it('reports a null entry in the plan as an HC-07 violation instead of crashing', () => {
    const { snapshot, assignments, tNeu, g3 } = setupScenario();
    const adjustment = { type: ADJUSTMENT_TYPE.MOVE, guestId: g3.id, toTableId: tNeu.id, toSeatNumber: 2 };
    for (const hole of [null, undefined]) {
      const res = validateAdjustment({ snapshot, assignments: [...assignments, hole], adjustment });
      expect(res.isValid).toBe(false);
      expect(res.errors).toEqual([]);
      expect(res.violations.map((v) => v.code)).toEqual([VIOLATION_CODE.UNKNOWN_REFERENCE]);
      expect(res.introducedViolations).toEqual([]); // it was there before the move
      expect(res.assignments.find((a) => a.guestId === g3.id)?.seatNumber).toBe(2);
    }
  });

  it('reports adjustment errors for unknown types, unassigned guests, and pre-existing violations cleanly', () => {
    const { snapshot, assignments, tNeu, g2, g3 } = setupScenario();

    const badType = validateAdjustment({
      snapshot,
      assignments,
      adjustment: { type: 'ROTATE' },
    });
    expect(badType.isValid).toBe(false);
    expect(badType.errors[0].code).toBe('UNKNOWN_ADJUSTMENT_TYPE');

    const missingGuest = validateAdjustment({
      snapshot,
      assignments,
      adjustment: { type: ADJUSTMENT_TYPE.TOGGLE_LOCK, guestId: 'gst_nonexistent' },
    });
    expect(missingGuest.isValid).toBe(false);
    expect(missingGuest.errors[0].code).toBe('GUEST_NOT_ASSIGNED');

    // Pre-existing violation: put g3 on tWarm seat 2 initially, then toggle lock on g3 -> violation exists, introducedViolations is empty
    const brokenAssignments = assignments.map((a) =>
      a.guestId === g3.id ? { ...a, tableId: assignments[0].tableId, seatNumber: 2 } : a,
    );
    const toggleOnBroken = validateAdjustment({
      snapshot,
      assignments: brokenAssignments,
      adjustment: { type: ADJUSTMENT_TYPE.TOGGLE_LOCK, guestId: g3.id, isLocked: true },
    });
    expect(toggleOnBroken.isValid).toBe(false);
    expect(toggleOnBroken.violations.length).toBeGreaterThan(0);
    expect(toggleOnBroken.introducedViolations).toEqual([]);

    // Same guest swap
    const sameSwap = validateAdjustment({
      snapshot,
      assignments,
      adjustment: { type: ADJUSTMENT_TYPE.SWAP, guestIdA: g2.id, guestIdB: g2.id },
    });
    expect(sameSwap.errors[0].code).toBe('SAME_GUEST');
    void tNeu;
  });
});
