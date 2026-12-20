/**
 * Property tests on arbitrary plans, most of them wrong in some way, against independent oracles: the
 * hard constraints (`HC-01`..`HC-07`), the lock audit, and feasibility (`F1`..`F8`) with locked guests.
 */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { RELATION_TYPE, RSVP_STATUS, SLOT_TYPE, TABLE_ZONE, VIOLATION_CODE } from '@shaadi/domain';
import { auditLockedAssignments, checkFeasibility, validatePlan } from '../../src/index.js';
import { makeTestAssignment, makeTestEvent, makeTestGuest, makeTestRelationship, makeTestTable } from '../helpers/builders.js';
import { expectedViolations, isBruteForceFeasible } from '../helpers/oracles.js';

/** What the plan holds for a guest, made from a correct assignment `a`. */
const ENTRIES = {
  correct: (a) => [a],
  notSeated: () => [],
  seatedTwice: (a, { lastTable }) => [a, { ...a, tableId: lastTable.id, seatNumber: a.seatNumber + 1 }],
  sameSeatTwice: (a) => [a, { ...a, slotType: null }],
  noSeatTwice: (a) => [{ ...a, seatNumber: 0 }, { ...a, seatNumber: null }],
  firstSeat: (a) => [{ ...a, seatNumber: 1 }], // usually taken
  seatZero: (a) => [{ ...a, seatNumber: 0 }],
  seatAboveCapacity: (a, { table }) => [{ ...a, seatNumber: table.capacity + 1 }],
  fractionalSeat: (a) => [{ ...a, seatNumber: a.seatNumber - 0.5 }],
  wrongSlotType: (a) => [{ ...a, slotType: a.slotType === SLOT_TYPE.STANDARD ? SLOT_TYPE.WHEELCHAIR : SLOT_TYPE.STANDARD }],
  unknownGuest: (a) => [{ ...a, guestId: 'gst_unknown' }],
  unknownTable: (a) => [{ ...a, tableId: 'tbl_unknown' }],
  noTable: (a) => [{ ...a, tableId: undefined }],
  nothing: (a) => [a, null],
};
const entryArb = fc.oneof(
  { weight: 5, arbitrary: fc.constant('correct') },
  { weight: 2, arbitrary: fc.constantFrom('seatedTwice', 'firstSeat') }, // clashes between entries
  { weight: 3, arbitrary: fc.constantFrom(...Object.keys(ENTRIES)) },
);
const oneIn = (n) => fc.nat(n - 1).map((x) => x === 0);

const arbitraryPlanArb = fc
  .record({
    tables: fc.array(
      fc.record({ capacity: fc.integer({ min: 1, max: 4 }), wc: fc.nat(4), zone: fc.constantFrom(...Object.values(TABLE_ZONE)) }),
      { minLength: 1, maxLength: 3 },
    ),
    guests: fc.array(
      fc.record({
        needs: fc.record({ requiresWheelchair: oneIn(4), requiresWarmSeating: oneIn(4) }),
        rsvpStatus: fc.constantFrom(...new Array(8).fill(RSVP_STATUS.CONFIRMED), RSVP_STATUS.PENDING, RSVP_STATUS.DECLINED),
        table: fc.nat(2),
        entry: entryArb,
        isUnlocked: oneIn(3),
      }),
      { maxLength: 7 },
    ),
    conflicts: fc.oneof(fc.constant([]), fc.array(fc.tuple(fc.nat(6), fc.nat(6)), { minLength: 5, maxLength: 20 })),
  })
  .map((raw) => {
    const event = makeTestEvent(960, 'Arbitrary plan');
    const tables = raw.tables.map(({ capacity, wc, zone }, i) =>
      makeTestTable(event.id, i + 1, { capacity, wheelchairSlots: Math.min(wc, capacity), zone }),
    );
    const guests = raw.guests.map(({ needs, rsvpStatus }, i) => makeTestGuest(event.id, i + 1, { ...needs, rsvpStatus }));
    const pairs = new Map();
    for (const [x, y] of guests.length > 0 ? raw.conflicts : []) {
      const [a, b] = [x % guests.length, y % guests.length].sort();
      if (a !== b) pairs.set(`${a}-${b}`, [guests[a].id, guests[b].id]);
    }
    const relationships = [...pairs.values()].map(([a, b]) => makeTestRelationship(event.id, a, b, RELATION_TYPE.CONFLICT));

    const seatsUsed = new Map();
    const plan = raw.guests.flatMap(({ table: t, entry, isUnlocked }, i) => {
      const table = tables[t % tables.length];
      const seatNumber = (seatsUsed.get(table) ?? 0) + 1; // the next seat, even when the table is full
      seatsUsed.set(table, seatNumber);
      const assignment = makeTestAssignment({ eventId: event.id, guestId: guests[i].id, table, seatNumber, isLocked: !isUnlocked });
      return ENTRIES[entry](assignment, { table, lastTable: tables.at(-1) });
    });
    return { snapshot: { event, families: [], tables, guests, relationships }, plan };
  });

describe('arbitrary plans (property-based)', () => {
  it('reports exactly the violations that HC-01..HC-07 define, whatever the input order', async () => {
    const seen = new Map(Object.values(VIOLATION_CODE).map((code) => [code, 0]));
    await fc.assert(
      fc.property(arbitraryPlanArb, ({ snapshot, plan }) => {
        const result = validatePlan({ snapshot, assignments: plan });
        const reported = result.violations.map((v) => [v.constraintId, v.code, ...v.guestIds].join(' ')).sort();
        expect(reported).toEqual(expectedViolations(snapshot, plan));
        expect(result.isValid).toBe(reported.length === 0);
        for (const [id, count] of Object.entries(result.violationCounts)) {
          expect(count, id).toBe(reported.filter((line) => line.startsWith(id)).length);
        }
        const { event, families, tables, guests, relationships } = snapshot;
        const reversed = { event, families, tables: [...tables].reverse(), guests: [...guests].reverse(), relationships: [...relationships].reverse() };
        expect(validatePlan({ snapshot: reversed, assignments: [...plan].reverse() })).toEqual(result);
        for (const v of result.violations) seen.set(v.code, seen.get(v.code) + 1);
      }),
      { numRuns: 400 },
    );
    for (const [code, count] of seen) expect(count, code).toBeGreaterThan(5); // not vacuous
  });

  it('accepts exactly the locks that can hold together, and F1-F8 stay sound (without conflicts: exact) around them', async () => {
    const seen = { accepted: 0, feasible: 0, infeasible: 0 };
    const reasons = new Set();
    await fc.assert(
      fc.property(arbitraryPlanArb, ({ snapshot, plan }) => {
        // Guests without a lock still get a seat later, and the slot type of a lock is derived again.
        const brokenBy = (locks) => expectedViolations(snapshot, locks).filter((line) => !/UNSEATED|SLOT_TYPE/.test(line));
        const { validLocks, unlocked } = auditLockedAssignments({ snapshot, baselineAssignments: plan });
        expect(validLocks.length + unlocked.length).toBe(plan.filter((a) => a?.isLocked).length);
        expect(brokenBy(validLocks)).toEqual([]);
        for (const lock of unlocked) {
          expect(brokenBy([...validLocks, lock]), lock.reason).not.toEqual([]);
          reasons.add(lock.reason);
        }

        const { feasible } = checkFeasibility({ snapshot, baselineAssignments: plan });
        const possible = isBruteForceFeasible(snapshot, validLocks);
        if (!feasible || snapshot.relationships.length === 0) expect(feasible).toBe(possible);
        if (validLocks.length > 0) {
          seen.accepted += 1;
          seen[feasible ? 'feasible' : 'infeasible'] += 1;
        }
      }),
      { numRuns: 400 },
    );
    for (const [what, count] of Object.entries(seen)) expect(count, what).toBeGreaterThan(5); // not vacuous
    expect([...reasons].sort()).toEqual([
      'LOCKED_CONFLICT',
      'LOCKED_DUPLICATE_GUEST',
      'LOCKED_DUPLICATE_SEAT',
      'LOCKED_GUEST_NOT_CONFIRMED',
      'LOCKED_INVALID_SEAT',
      'LOCKED_UNKNOWN_GUEST',
      'LOCKED_UNKNOWN_TABLE',
      'LOCKED_WARM_VIOLATION',
      'LOCKED_WHEELCHAIR_VIOLATION',
    ]);
  });
});
