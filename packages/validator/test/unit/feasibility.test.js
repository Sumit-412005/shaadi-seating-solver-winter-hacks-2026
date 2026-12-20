import { describe, expect, it } from 'vitest';
import {
  FEASIBILITY_CHECK_ID,
  FEASIBILITY_WARNING_CODE,
  RELATION_TYPE,
  RSVP_STATUS,
  TABLE_ZONE,
} from '@shaadi/domain';
import {
  buildInfeasibleFixtures,
  buildInvalidInputFixtures,
} from '../../../domain/test/fixtures/invalidAndInfeasible.js';
import { checkFeasibility, findGreedyConflictClique } from '../../src/index.js';
import {
  makeTestAssignment,
  makeTestEvent,
  makeTestGuest,
  makeTestRelationship,
  makeTestTable,
} from '../helpers/builders.js';

describe('checkFeasibility (F1-F8)', () => {
  it('detects all four AC-02 infeasible scenarios with exact deficits', () => {
    // 1. 12 confirmed wheelchair users, 8 wheelchair seats -> F2, deficit 4
    const e1 = makeTestEvent(1, 'AC02-F2');
    const g1 = Array.from({ length: 12 }, (_, i) =>
      makeTestGuest(e1.id, i + 1, { requiresWheelchair: true }),
    );
    const t1 = [
      ...Array.from({ length: 4 }, (_, i) =>
        makeTestTable(e1.id, i + 1, { capacity: 10, wheelchairSlots: 2, zone: TABLE_ZONE.NEUTRAL }),
      ),
      makeTestTable(e1.id, 5, { capacity: 10, wheelchairSlots: 0, zone: TABLE_ZONE.WARM }),
    ];
    const r1 = checkFeasibility({
      snapshot: { event: e1, families: [], guests: g1, tables: t1, relationships: [] },
    });
    expect(r1.outcome).toBe('INFEASIBLE');
    expect(r1.feasible).toBe(false);
    expect(r1.blockers).toEqual([
      { check: FEASIBILITY_CHECK_ID.F2, required: 12, available: 8, deficit: 4 },
    ]);

    // 2. 25 confirmed warm-required guests, 20 seats at WARM tables -> F3, deficit 5
    const e2 = makeTestEvent(2, 'AC02-F3');
    const g2 = Array.from({ length: 25 }, (_, i) =>
      makeTestGuest(e2.id, i + 1, { requiresWarmSeating: true }),
    );
    const t2 = [
      makeTestTable(e2.id, 1, { capacity: 10, zone: TABLE_ZONE.WARM }),
      makeTestTable(e2.id, 2, { capacity: 10, zone: TABLE_ZONE.WARM }),
      makeTestTable(e2.id, 3, { capacity: 20, zone: TABLE_ZONE.NEUTRAL }),
    ];
    const r2 = checkFeasibility({
      snapshot: { event: e2, families: [], guests: g2, tables: t2, relationships: [] },
    });
    expect(r2.outcome).toBe('INFEASIBLE');
    expect(r2.blockers.map((b) => [b.check, b.deficit])).toEqual([
      ['F3', 5],
      ['F5', 5],
    ]);

    // 3. 3 wheelchair+warm guests, 10 wc total, 2 at WARM -> F4 deficit 1 while F2 passes
    const e3 = makeTestEvent(3, 'AC02-F4');
    const g3 = Array.from({ length: 3 }, (_, i) =>
      makeTestGuest(e3.id, i + 1, { requiresWheelchair: true, requiresWarmSeating: true }),
    );
    const t3 = [
      makeTestTable(e3.id, 1, { capacity: 10, wheelchairSlots: 2, zone: TABLE_ZONE.WARM }),
      makeTestTable(e3.id, 2, { capacity: 10, wheelchairSlots: 8, zone: TABLE_ZONE.NEUTRAL }),
    ];
    const r3 = checkFeasibility({
      snapshot: { event: e3, families: [], guests: g3, tables: t3, relationships: [] },
    });
    expect(r3.outcome).toBe('INFEASIBLE');
    expect(r3.checks.find((c) => c.check === 'F2')?.status).toBe('PASSED');
    expect(r3.blockers).toEqual([
      { check: FEASIBILITY_CHECK_ID.F4, required: 3, available: 2, deficit: 1 },
    ]);

    // 4. 405 confirmed guests, 400 seats -> F1, deficit 5
    const e4 = makeTestEvent(4, 'AC02-F1');
    const g4 = Array.from({ length: 405 }, (_, i) => makeTestGuest(e4.id, i + 1));
    const t4 = Array.from({ length: 40 }, (_, i) =>
      makeTestTable(e4.id, i + 1, { capacity: 10, zone: TABLE_ZONE.NEUTRAL }),
    );
    const r4 = checkFeasibility({
      snapshot: { event: e4, families: [], guests: g4, tables: t4, relationships: [] },
    });
    expect(r4.outcome).toBe('INFEASIBLE');
    expect(r4.blockers).toEqual([
      { check: FEASIBILITY_CHECK_ID.F1, required: 405, available: 400, deficit: 5 },
    ]);
  });

  it('verifies all domain buildInfeasibleFixtures scenarios', () => {
    const fixtures = buildInfeasibleFixtures();

    expect(checkFeasibility({ snapshot: fixtures.f1TotalDeficit }).blockers[0].check).toBe('F1');
    expect(checkFeasibility({ snapshot: fixtures.f2WheelchairDeficit }).blockers[0].check).toBe('F2');
    expect(checkFeasibility({ snapshot: fixtures.f3WarmDeficit }).blockers.some((b) => b.check === 'F3')).toBe(true);
    expect(checkFeasibility({ snapshot: fixtures.f4WarmWheelchairDeficit }).blockers[0].check).toBe('F4');

    // F5 overflow: F1..F4 pass, F5 fails with deficit 1
    const f5Res = checkFeasibility({ snapshot: fixtures.f5WarmOverflowDeficit });
    expect(f5Res.outcome).toBe('INFEASIBLE');
    expect(f5Res.checks.slice(0, 4).every((c) => c.status === 'PASSED')).toBe(true);
    expect(f5Res.blockers).toEqual([{ check: 'F5', required: 8, available: 7, deficit: 1 }]);

    // F6 conflict clique
    const f6Res = checkFeasibility({ snapshot: fixtures.f6ConflictClique });
    expect(f6Res.outcome).toBe('INFEASIBLE');
    expect(f6Res.blockers[0].check).toBe('F6');
    expect(f6Res.blockers[0].guestIds).toHaveLength(3);

    // Zero confirmed -> FEASIBLE + NO_CONFIRMED_GUESTS
    const zcRes = checkFeasibility({ snapshot: fixtures.zeroConfirmed });
    expect(zcRes.outcome).toBe('FEASIBLE');
    expect(zcRes.feasible).toBe(true);
    expect(zcRes.warnings.some((w) => w.code === FEASIBILITY_WARNING_CODE.NO_CONFIRMED_GUESTS)).toBe(true);

    // Zero tables with 1 confirmed guest -> INFEASIBLE (F1 + F6)
    const ztRes = checkFeasibility({ snapshot: fixtures.zeroTables });
    expect(ztRes.outcome).toBe('INFEASIBLE');
    expect(ztRes.blockers.some((b) => b.check === 'F1' && b.deficit === 1)).toBe(true);
  });

  it('checks F7 (warm conflict clique) and F8 (wheelchair conflict clique)', () => {
    // F7: 3 warm-required mutually conflicting guests, 2 WARM tables + 5 NEUTRAL tables -> F6 passes, F7 fails
    const e7 = makeTestEvent(7, 'F7');
    const warmGuests = [1, 2, 3].map((i) => makeTestGuest(e7.id, i, { requiresWarmSeating: true }));
    const t7 = [
      makeTestTable(e7.id, 1, { capacity: 10, zone: TABLE_ZONE.WARM }),
      makeTestTable(e7.id, 2, { capacity: 10, zone: TABLE_ZONE.WARM }),
      makeTestTable(e7.id, 3, { capacity: 10, zone: TABLE_ZONE.NEUTRAL }),
      makeTestTable(e7.id, 4, { capacity: 10, zone: TABLE_ZONE.NEUTRAL }),
    ];
    const rel7 = [
      makeTestRelationship(e7.id, warmGuests[0].id, warmGuests[1].id, RELATION_TYPE.CONFLICT),
      makeTestRelationship(e7.id, warmGuests[1].id, warmGuests[2].id, RELATION_TYPE.CONFLICT),
      makeTestRelationship(e7.id, warmGuests[0].id, warmGuests[2].id, RELATION_TYPE.CONFLICT),
    ];
    const r7 = checkFeasibility({
      snapshot: { event: e7, families: [], guests: warmGuests, tables: t7, relationships: rel7 },
    });
    expect(r7.outcome).toBe('INFEASIBLE');
    expect(r7.checks.find((c) => c.check === 'F6')?.status).toBe('PASSED');
    expect(r7.blockers).toEqual([
      {
        check: 'F7',
        required: 3,
        available: 2,
        deficit: 1,
        guestIds: warmGuests.map((g) => g.id).sort(),
      },
    ]);

    // F8: 3 wheelchair mutually conflicting guests, 2 wheelchair tables + 2 standard tables -> F6 passes, F8 fails
    const e8 = makeTestEvent(8, 'F8');
    const wcGuests = [1, 2, 3].map((i) => makeTestGuest(e8.id, i, { requiresWheelchair: true }));
    const t8 = [
      makeTestTable(e8.id, 1, { capacity: 10, wheelchairSlots: 2, zone: TABLE_ZONE.NEUTRAL }),
      makeTestTable(e8.id, 2, { capacity: 10, wheelchairSlots: 2, zone: TABLE_ZONE.NEUTRAL }),
      makeTestTable(e8.id, 3, { capacity: 10, wheelchairSlots: 0, zone: TABLE_ZONE.NEUTRAL }),
      makeTestTable(e8.id, 4, { capacity: 10, wheelchairSlots: 0, zone: TABLE_ZONE.NEUTRAL }),
    ];
    const rel8 = [
      makeTestRelationship(e8.id, wcGuests[0].id, wcGuests[1].id, RELATION_TYPE.CONFLICT),
      makeTestRelationship(e8.id, wcGuests[1].id, wcGuests[2].id, RELATION_TYPE.CONFLICT),
      makeTestRelationship(e8.id, wcGuests[0].id, wcGuests[2].id, RELATION_TYPE.CONFLICT),
    ];
    const r8 = checkFeasibility({
      snapshot: { event: e8, families: [], guests: wcGuests, tables: t8, relationships: rel8 },
    });
    expect(r8.outcome).toBe('INFEASIBLE');
    expect(r8.checks.find((c) => c.check === 'F6')?.status).toBe('PASSED');
    expect(r8.blockers).toEqual([
      {
        check: 'F8',
        required: 3,
        available: 2,
        deficit: 1,
        guestIds: wcGuests.map((g) => g.id).sort(),
      },
    ]);
  });

  it('passes boundary equality (demand === supply) and never claims INFEASIBLE without proof (C5 on 2 tables)', () => {
    // Exact boundary: 2 warm+wc, 2 non-warm wc, 2 warm seats (2 wc), 2 non-warm seats (2 wc)
    const e = makeTestEvent(10, 'Boundary');
    const g = [
      makeTestGuest(e.id, 1, { requiresWheelchair: true, requiresWarmSeating: true }),
      makeTestGuest(e.id, 2, { requiresWheelchair: true, requiresWarmSeating: true }),
      makeTestGuest(e.id, 3, { requiresWheelchair: true }),
      makeTestGuest(e.id, 4, { requiresWheelchair: true }),
    ];
    const t = [
      makeTestTable(e.id, 1, { capacity: 2, wheelchairSlots: 2, zone: TABLE_ZONE.WARM }),
      makeTestTable(e.id, 2, { capacity: 2, wheelchairSlots: 2, zone: TABLE_ZONE.NEUTRAL }),
    ];
    const boundRes = checkFeasibility({
      snapshot: { event: e, families: [], guests: g, tables: t, relationships: [] },
    });
    expect(boundRes.outcome).toBe('FEASIBLE');
    expect(boundRes.checks.every((c) => c.status === 'PASSED')).toBe(true);

    // 5-cycle conflict graph on 2 tables: unseatable (chromatic number 3), max clique size = 2 <= 2 tables -> must NOT say INFEASIBLE
    const ec5 = makeTestEvent(11, 'C5-No-Clique-Proof');
    const gc5 = Array.from({ length: 5 }, (_, i) => makeTestGuest(ec5.id, i + 1));
    const tc5 = [
      makeTestTable(ec5.id, 1, { capacity: 5, zone: TABLE_ZONE.NEUTRAL }),
      makeTestTable(ec5.id, 2, { capacity: 5, zone: TABLE_ZONE.NEUTRAL }),
    ];
    const relc5 = [
      makeTestRelationship(ec5.id, gc5[0].id, gc5[1].id, RELATION_TYPE.CONFLICT),
      makeTestRelationship(ec5.id, gc5[1].id, gc5[2].id, RELATION_TYPE.CONFLICT),
      makeTestRelationship(ec5.id, gc5[2].id, gc5[3].id, RELATION_TYPE.CONFLICT),
      makeTestRelationship(ec5.id, gc5[3].id, gc5[4].id, RELATION_TYPE.CONFLICT),
      makeTestRelationship(ec5.id, gc5[4].id, gc5[0].id, RELATION_TYPE.CONFLICT),
    ];
    const c5Res = checkFeasibility({
      snapshot: { event: ec5, families: [], guests: gc5, tables: tc5, relationships: relc5 },
    });
    expect(c5Res.outcome).toBe('FEASIBLE');
    expect(c5Res.checks.find((c) => c.check === 'F6')?.largestCliqueSize).toBe(2);
    expect(c5Res.checks.find((c) => c.check === 'F6')?.message).toContain('incomplete');
    expect(c5Res.warnings.some((w) => w.code === FEASIBILITY_WARNING_CODE.HIGH_CONFLICT_DEGREE)).toBe(true);
  });

  it('distinguishes INVALID_INPUT from INFEASIBLE and accounts for locked seats + warnings', () => {
    const invalid = buildInvalidInputFixtures();
    const invRes = checkFeasibility({ snapshot: invalid.iv01WheelchairExceedsCapacity });
    expect(invRes.outcome).toBe('INVALID_INPUT');
    expect(invRes.feasible).toBe(false);
    expect(invRes.inputErrors.length).toBeGreaterThan(0);
    expect(invRes.checks).toEqual([]);

    // Locked non-wheelchair guest occupying the only wheelchair seat reduces available wheelchair seats to 0 -> F2 fails
    const e = makeTestEvent(12, 'Locked WC seat');
    const nonWc = makeTestGuest(e.id, 1, { requiresWheelchair: false });
    const wcUser = makeTestGuest(e.id, 2, { requiresWheelchair: true });
    const pendingWc = makeTestGuest(e.id, 3, { rsvpStatus: RSVP_STATUS.PENDING, requiresWheelchair: true });
    const invalidLockGuest = makeTestGuest(e.id, 4, { rsvpStatus: RSVP_STATUS.DECLINED });
    const tbl = makeTestTable(e.id, 1, { capacity: 4, wheelchairSlots: 1, zone: TABLE_ZONE.NEUTRAL });
    const warmSpare = makeTestTable(e.id, 2, { capacity: 4, wheelchairSlots: 0, zone: TABLE_ZONE.WARM });
    const baseline = [
      makeTestAssignment({ eventId: e.id, guestId: nonWc.id, table: tbl, seatNumber: 1, isLocked: true }),
      makeTestAssignment({ eventId: e.id, guestId: invalidLockGuest.id, table: tbl, seatNumber: 2, isLocked: true }),
    ];
    const lockRes = checkFeasibility({
      snapshot: { event: e, families: [], guests: [nonWc, wcUser, pendingWc, invalidLockGuest], tables: [tbl, warmSpare], relationships: [] },
      baselineAssignments: baseline,
    });
    expect(lockRes.outcome).toBe('INFEASIBLE');
    expect(lockRes.blockers).toEqual([{ check: 'F2', required: 1, available: 0, deficit: 1 }]);
    expect(lockRes.stats.lockedCount).toBe(1);
    expect(lockRes.stats.unlocked).toHaveLength(1);
    expect(lockRes.stats.unlocked[0].reason).toBe('LOCKED_GUEST_NOT_CONFIRMED');
  });

  it('produces deterministic results regardless of input array order and exports findGreedyConflictClique', () => {
    const e = makeTestEvent(13, 'Determinism');
    const guests = Array.from({ length: 6 }, (_, i) => makeTestGuest(e.id, i + 1));
    const tables = [
      makeTestTable(e.id, 1, { capacity: 4, zone: TABLE_ZONE.WARM }),
      makeTestTable(e.id, 2, { capacity: 4, zone: TABLE_ZONE.NEUTRAL }),
    ];
    const rels = [
      makeTestRelationship(e.id, guests[0].id, guests[1].id, RELATION_TYPE.CONFLICT),
      makeTestRelationship(e.id, guests[1].id, guests[2].id, RELATION_TYPE.CONFLICT),
      makeTestRelationship(e.id, guests[0].id, guests[2].id, RELATION_TYPE.CONFLICT),
    ];

    const r1 = checkFeasibility({ snapshot: { event: e, families: [], guests, tables, relationships: rels } });
    const r2 = checkFeasibility({
      snapshot: {
        event: e,
        families: [],
        guests: [...guests].reverse(),
        tables: [...tables].reverse(),
        relationships: [...rels].reverse(),
      },
    });
    expect(r1).toEqual(r2);
    expect(r1.checks.map((c) => c.check)).toEqual(['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8']);
    expect(findGreedyConflictClique([], new Map())).toEqual([]);
  });
});
