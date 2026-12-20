import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WEIGHTS,
  InputValidationError,
  OPTIMIZATION_MODE,
  RELATION_TYPE,
  RSVP_STATUS,
  TABLE_ZONE,
} from '@shaadi/domain';
import { combineScores, resolveWeights, scorePlan } from '../../src/index.js';
import {
  makeTestAssignment,
  makeTestEvent,
  makeTestFamily,
  makeTestGuest,
  makeTestRelationship,
  makeTestTable,
} from '../helpers/builders.js';

describe('soft preferences (SP-01..SP-05) and normalization', () => {
  it('computes hand-verified SP-01 family cohesion across splits and oversized families', () => {
    const e = makeTestEvent(1);
    const fam4 = makeTestFamily(e.id, 1);
    const t1 = makeTestTable(e.id, 1, { capacity: 10 });
    const t2 = makeTestTable(e.id, 2, { capacity: 10 });
    const members = [1, 2, 3, 4].map((i) => makeTestGuest(e.id, i, { familyId: fam4.id }));

    // 4 members split 2 + 2 across t1, t2: pairs = C(2,2)+C(2,2)=2, ideal=C(4,2)=6 -> s1 = 2/6 = 1/3
    const resSplit = scorePlan({
      snapshot: { event: e, families: [fam4], tables: [t1, t2], guests: members, relationships: [] },
      assignments: [
        makeTestAssignment({ eventId: e.id, guestId: members[0].id, table: t1, seatNumber: 1 }),
        makeTestAssignment({ eventId: e.id, guestId: members[1].id, table: t1, seatNumber: 2 }),
        makeTestAssignment({ eventId: e.id, guestId: members[2].id, table: t2, seatNumber: 1 }),
        makeTestAssignment({ eventId: e.id, guestId: members[3].id, table: t2, seatNumber: 2 }),
      ],
    });
    expect(resSplit.components['SP-01']).toBeCloseTo(1 / 3, 10);

    // Oversized family of 12 with max table capacity M=10 -> ideal split is 6+6 -> C(6,2)+C(6,2)=30 pairs.
    // If seated 10 + 2 -> pairs = C(10,2)+C(2,2) = 46 -> min(1, 46/30) = 1.0
    const fam12 = makeTestFamily(e.id, 2);
    const bigMembers = Array.from({ length: 12 }, (_, i) =>
      makeTestGuest(e.id, 10 + i, { familyId: fam12.id }),
    );
    const resBig = scorePlan({
      snapshot: { event: e, families: [fam12], tables: [t1, t2], guests: bigMembers, relationships: [] },
      assignments: [
        ...bigMembers.slice(0, 10).map((g, idx) =>
          makeTestAssignment({ eventId: e.id, guestId: g.id, table: t1, seatNumber: idx + 1 }),
        ),
        ...bigMembers.slice(10).map((g, idx) =>
          makeTestAssignment({ eventId: e.id, guestId: g.id, table: t2, seatNumber: idx + 1 }),
        ),
      ],
    });
    expect(resBig.components['SP-01']).toBe(1);
  });

  it('computes hand-verified SP-02 friend links and excludes same-family friend edges', () => {
    const e = makeTestEvent(2);
    const fam = makeTestFamily(e.id, 1);
    const t1 = makeTestTable(e.id, 1, { capacity: 10 });
    const t2 = makeTestTable(e.id, 2, { capacity: 10 });
    const g1 = makeTestGuest(e.id, 1, { familyId: fam.id });
    const g2 = makeTestGuest(e.id, 2, { familyId: fam.id }); // same family as g1 -> excluded from SP-02
    const g3 = makeTestGuest(e.id, 3, { familyId: null });
    const g4 = makeTestGuest(e.id, 4, { familyId: null });

    const rels = [
      makeTestRelationship(e.id, g1.id, g2.id, RELATION_TYPE.FRIEND, 3), // ignored by SP-02
      makeTestRelationship(e.id, g1.id, g3.id, RELATION_TYPE.FRIEND, 2), // matched at t1
      makeTestRelationship(e.id, g3.id, g4.id, RELATION_TYPE.FRIEND, 1), // separated t1 vs t2
    ];

    const res = scorePlan({
      snapshot: { event: e, families: [fam], tables: [t1, t2], guests: [g1, g2, g3, g4], relationships: rels },
      assignments: [
        makeTestAssignment({ eventId: e.id, guestId: g1.id, table: t1, seatNumber: 1 }),
        makeTestAssignment({ eventId: e.id, guestId: g2.id, table: t2, seatNumber: 1 }),
        makeTestAssignment({ eventId: e.id, guestId: g3.id, table: t1, seatNumber: 2 }),
        makeTestAssignment({ eventId: e.id, guestId: g4.id, table: t2, seatNumber: 2 }),
      ],
    });
    // Only edges (g1,g3) weight 2 and (g3,g4) weight 1 count -> 2 / (2 + 1) = 2/3
    expect(res.components['SP-02']).toBeCloseTo(2 / 3, 10);
  });

  it('computes SP-03 preferred zones (excluding requiresWarmSeating) and SP-04 utilization', () => {
    const e = makeTestEvent(3);
    const warmT = makeTestTable(e.id, 1, { capacity: 10, zone: TABLE_ZONE.WARM });
    const neutralT = makeTestTable(e.id, 2, { capacity: 10, zone: TABLE_ZONE.NEUTRAL });
    const unusedT = makeTestTable(e.id, 3, { capacity: 10, zone: TABLE_ZONE.DRAFT_PRONE });

    const gReqWarm = makeTestGuest(e.id, 1, { requiresWarmSeating: true, preferredZone: TABLE_ZONE.WARM }); // excluded from SP-03
    const gPref1 = makeTestGuest(e.id, 2, { preferredZone: TABLE_ZONE.WARM }); // matched at warmT
    const gPref2 = makeTestGuest(e.id, 3, { preferredZone: TABLE_ZONE.WARM }); // missed at neutralT
    const gNoPref = makeTestGuest(e.id, 4, { preferredZone: null });

    const res = scorePlan({
      snapshot: {
        event: e,
        families: [],
        tables: [warmT, neutralT, unusedT],
        guests: [gReqWarm, gPref1, gPref2, gNoPref],
        relationships: [],
      },
      assignments: [
        makeTestAssignment({ eventId: e.id, guestId: gReqWarm.id, table: warmT, seatNumber: 1 }),
        makeTestAssignment({ eventId: e.id, guestId: gPref1.id, table: warmT, seatNumber: 2 }),
        makeTestAssignment({ eventId: e.id, guestId: gPref2.id, table: neutralT, seatNumber: 1 }),
        makeTestAssignment({ eventId: e.id, guestId: gNoPref.id, table: warmT, seatNumber: 3 }),
      ],
    });

    // SP-03: gPref1 matched, gPref2 missed -> 0.5
    expect(res.components['SP-03']).toBe(0.5);
    // SP-04: warmT has 3/10 (0.3/0.6 = 0.5), neutralT has 1/10 (0.1/0.6 = 1/6), unusedT ignored -> (0.5 + 1/6)/2 = 1/3
    expect(res.components['SP-04']).toBeCloseTo(1 / 3, 10);
  });

  it('computes SP-05 stability in INCREMENTAL mode and ignores it in FULL mode', () => {
    const e = makeTestEvent(4);
    const t1 = makeTestTable(e.id, 1, { capacity: 10 });
    const t2 = makeTestTable(e.id, 2, { capacity: 10 });
    const g1 = makeTestGuest(e.id, 1); // same table + same seat -> 1.0
    const g2 = makeTestGuest(e.id, 2); // same table + different seat -> 0.85
    const g3 = makeTestGuest(e.id, 3); // moved table -> 0.0
    const g4Declined = makeTestGuest(e.id, 4, { rsvpStatus: RSVP_STATUS.DECLINED }); // excluded from R

    const baseline = [
      makeTestAssignment({ eventId: e.id, guestId: g1.id, table: t1, seatNumber: 1 }),
      makeTestAssignment({ eventId: e.id, guestId: g2.id, table: t1, seatNumber: 2 }),
      makeTestAssignment({ eventId: e.id, guestId: g3.id, table: t1, seatNumber: 3 }),
      makeTestAssignment({ eventId: e.id, guestId: g4Declined.id, table: t1, seatNumber: 4 }),
    ];
    const current = [
      makeTestAssignment({ eventId: e.id, guestId: g1.id, table: t1, seatNumber: 1 }),
      makeTestAssignment({ eventId: e.id, guestId: g2.id, table: t1, seatNumber: 5 }),
      makeTestAssignment({ eventId: e.id, guestId: g3.id, table: t2, seatNumber: 1 }),
    ];

    const incRes = scorePlan({
      snapshot: { event: e, families: [], tables: [t1, t2], guests: [g1, g2, g3, g4Declined], relationships: [] },
      assignments: current,
      mode: OPTIMIZATION_MODE.INCREMENTAL,
      baselineAssignments: baseline,
    });
    expect(incRes.components['SP-05']).toBeCloseTo((1 + 0.85 + 0) / 3, 10);
    expect(incRes.applicable).toContain('SP-05');

    const fullRes = scorePlan({
      snapshot: { event: e, families: [], tables: [t1, t2], guests: [g1, g2, g3, g4Declined], relationships: [] },
      assignments: current,
      mode: OPTIMIZATION_MODE.FULL,
      baselineAssignments: baseline,
    });
    expect(fullRes.components['SP-05']).toBeCloseTo((1 + 0.85 + 0) / 3, 10);
    // In FULL mode SP-05 weight is 0, so it is excluded from `applicable` weighted sum
    expect(fullRes.applicable).not.toContain('SP-05');
  });

  it('normalizes scores across applicable components, handles zero-applicable data, and validates weights', () => {
    const e = makeTestEvent(5);
    const t = makeTestTable(e.id, 1, { capacity: 10 });
    const g = makeTestGuest(e.id, 1);

    // No assignments, no families, no friends, no preferred zone, no baseline -> zero applicable -> total 100
    const emptyRes = scorePlan({
      snapshot: { event: e, families: [], tables: [t], guests: [g], relationships: [] },
      assignments: [],
    });
    expect(emptyRes.applicable).toEqual([]);
    expect(emptyRes.applicableWeightSum).toBe(0);
    expect(emptyRes.total).toBe(100);
    expect(Object.values(emptyRes.components).every((v) => v === null)).toBe(true);

    // Check default weights sum to 100
    const fullSum = Object.values(DEFAULT_WEIGHTS.FULL).reduce((a, b) => a + b, 0);
    const incSum = Object.values(DEFAULT_WEIGHTS.INCREMENTAL).reduce((a, b) => a + b, 0);
    expect(fullSum).toBe(100);
    expect(incSum).toBe(100);

    // combineScores normalization with custom weights
    const combined = combineScores(
      { 'SP-01': 0.5, 'SP-02': null, 'SP-03': 1, 'SP-04': 0.25, 'SP-05': null },
      resolveWeights(OPTIMIZATION_MODE.FULL, { 'SP-01': 20, 'SP-03': 20, 'SP-04': 40 }),
    );
    expect(combined.applicableWeightSum).toBe(80);
    expect(combined.total).toBeCloseTo(100 * ((20 * 0.5 + 20 * 1 + 40 * 0.25) / 80), 10);

    expect(() => resolveWeights(OPTIMIZATION_MODE.FULL, { 'SP-01': 150 })).toThrow(InputValidationError);
    expect(() => resolveWeights('BOGUS')).toThrow(InputValidationError);
  });
});
