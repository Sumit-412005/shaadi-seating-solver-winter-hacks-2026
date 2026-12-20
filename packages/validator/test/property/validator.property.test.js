/**
 * Property tests of the validator: valid plans, injected violations, score ranges, feasibility proofs.
 *
 * `fc.assert` returns a promise (fast-check 5), also for synchronous properties, so every call must be
 * awaited: otherwise the test passes whatever the property finds. `npm run lint` enforces this.
 *
 * Each property is a function of the validator under test. The last block runs all of them on
 * deliberately broken validators, to prove that they fail when a rule is wrong.
 */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  OPTIMIZATION_MODE,
  RELATION_TYPE,
  RSVP_STATUS,
  SLOT_TYPE,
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
import { isBruteForceFeasible } from '../helpers/oracles.js';

const ZONES = [TABLE_ZONE.WARM, TABLE_ZONE.NEUTRAL, TABLE_ZONE.DRAFT_PRONE];
const VALIDATOR = { checkFeasibility, scorePlan, validatePlan };

/**
 * fast-check arbitrary producing a valid-by-construction seating instance (snapshot + assignments).
 */
const validInstanceArb = fc
  .record({
    tableSpecs: fc.array(
      fc.record({
        capacity: fc.integer({ min: 1, max: 5 }),
        wcRatio: fc.integer({ min: 0, max: 5 }),
        zone: fc.constantFrom(...ZONES),
      }),
      { minLength: 1, maxLength: 4 },
    ),
    familyCount: fc.integer({ min: 0, max: 3 }),
    extraNonConfirmed: fc.integer({ min: 0, max: 3 }),
    occupyMask: fc.array(fc.boolean(), { minLength: 20, maxLength: 20 }),
    prefZones: fc.array(fc.constantFrom(null, ...ZONES), { minLength: 20, maxLength: 20 }),
    familyChoices: fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 20, maxLength: 20 }),
    conflictSalt: fc.integer({ min: 0, max: 1000 }),
  })
  .map((raw) => {
    const event = makeTestEvent(900, 'Property Event');
    const families = Array.from({ length: raw.familyCount }, (_, i) => makeTestFamily(event.id, i + 1));
    const tables = raw.tableSpecs.map((spec, idx) =>
      makeTestTable(event.id, idx + 1, {
        capacity: spec.capacity,
        wheelchairSlots: Math.min(spec.wcRatio, spec.capacity),
        zone: spec.zone,
      }),
    );

    const guests = [];
    const assignments = [];
    const tableOfGuest = new Map();
    let guestIdx = 1;

    // Seat a valid subset of confirmed guests on distinct valid slots
    let maskPos = 0;
    for (const table of tables) {
      for (let seat = 1; seat <= table.capacity; seat++) {
        const occupy = raw.occupyMask[maskPos % raw.occupyMask.length];
        const prefZone = raw.prefZones[maskPos % raw.prefZones.length];
        const famChoice = raw.familyChoices[maskPos % raw.familyChoices.length];
        maskPos += 1;
        if (!occupy) continue;

        const isWcSlot = seat <= table.wheelchairSlots;
        const requiresWheelchair = isWcSlot && (guestIdx + raw.conflictSalt) % 2 === 0;
        const requiresWarmSeating = table.zone === TABLE_ZONE.WARM && (guestIdx + raw.conflictSalt) % 3 === 0;
        const familyId =
          families.length > 0 && famChoice > 0 ? families[(famChoice - 1) % families.length].id : null;

        const guest = makeTestGuest(event.id, guestIdx++, {
          familyId,
          rsvpStatus: RSVP_STATUS.CONFIRMED,
          requiresWheelchair,
          requiresWarmSeating,
          preferredZone: prefZone,
        });
        guests.push(guest);
        tableOfGuest.set(guest.id, table.id);
        assignments.push(
          makeTestAssignment({ eventId: event.id, guestId: guest.id, table, seatNumber: seat }),
        );
      }
    }

    // Add unseated PENDING / DECLINED guests
    for (let i = 0; i < raw.extraNonConfirmed; i++) {
      guests.push(
        makeTestGuest(event.id, guestIdx++, {
          rsvpStatus: i % 2 === 0 ? RSVP_STATUS.PENDING : RSVP_STATUS.DECLINED,
        }),
      );
    }

    // Add conflict edges only between guests seated at DIFFERENT tables; some other pairs are friends
    const relationships = [];
    for (let i = 0; i < guests.length; i++) {
      for (let j = i + 1; j < guests.length; j++) {
        const tA = tableOfGuest.get(guests[i].id);
        const tB = tableOfGuest.get(guests[j].id);
        if (tA && tB && tA !== tB && (i + j + raw.conflictSalt) % 5 === 0) {
          relationships.push(
            makeTestRelationship(event.id, guests[i].id, guests[j].id, RELATION_TYPE.CONFLICT),
          );
        } else if ((i + 2 * j + raw.conflictSalt) % 4 === 0) {
          relationships.push(
            makeTestRelationship(event.id, guests[i].id, guests[j].id, RELATION_TYPE.FRIEND, 1 + ((i + j) % 3)),
          );
        }
      }
    }

    return {
      snapshot: { event, families, tables, guests, relationships },
      assignments,
      tableOfGuest,
    };
  });

/** Tiny conflict-free (or, with `edgeMask`, conflicting) snapshot of confirmed guests for the brute-force comparison. */
function tinySnapshot(event, { tables, guests, edgeMask = [] }) {
  const builtGuests = guests.map((g, i) => makeTestGuest(event.id, i + 1, g));
  const relationships = [];
  let edgeIdx = 0;
  for (let i = 0; i < builtGuests.length; i++) {
    for (let j = i + 1; j < builtGuests.length; j++) {
      if (edgeMask[edgeIdx++ % edgeMask.length]) {
        relationships.push(
          makeTestRelationship(event.id, builtGuests[i].id, builtGuests[j].id, RELATION_TYPE.CONFLICT),
        );
      }
    }
  }
  return {
    event,
    families: [],
    tables: tables.map((t, i) =>
      makeTestTable(event.id, i + 1, {
        capacity: t.capacity,
        wheelchairSlots: Math.min(t.wc, t.capacity),
        zone: t.zone,
      }),
    ),
    guests: builtGuests,
    relationships,
  };
}

// ---------------------------------------------------------------------------------------------
// The five properties, each a function of the validator under test
// ---------------------------------------------------------------------------------------------

const acceptsValidPlans = (validator) =>
  fc.property(validInstanceArb, ({ snapshot, assignments }) => {
    const res1 = validator.validatePlan({ snapshot, assignments });
    expect(res1.isValid).toBe(true);
    expect(res1.violations).toEqual([]);

    const shuffled = {
      event: snapshot.event,
      families: [...snapshot.families].reverse(),
      tables: [...snapshot.tables].reverse(),
      guests: [...snapshot.guests].reverse(),
      relationships: [...snapshot.relationships].reverse(),
    };
    const res2 = validator.validatePlan({
      snapshot: shuffled,
      assignments: [...assignments].reverse(),
    });
    expect(res2).toEqual(res1);
  });

const detectsMutations = (validator) =>
  fc.property(
    validInstanceArb.filter((inst) => inst.assignments.length >= 1),
    ({ snapshot, assignments }) => {
      // 1. Drop first assignment -> UNSEATED_CONFIRMED_GUEST
      const dropped = validator.validatePlan({ snapshot, assignments: assignments.slice(1) });
      expect(dropped.isValid).toBe(false);
      expect(dropped.violations.some((v) => v.code === VIOLATION_CODE.UNSEATED_CONFIRMED_GUEST)).toBe(true);

      // 2. Mark first seated guest PENDING -> NON_CONFIRMED_GUEST_SEATED
      const firstGuestId = assignments[0].guestId;
      const pendingSnap = {
        ...snapshot,
        guests: snapshot.guests.map((g) =>
          g.id === firstGuestId ? { ...g, rsvpStatus: RSVP_STATUS.PENDING } : g,
        ),
      };
      const pendingRes = validator.validatePlan({ snapshot: pendingSnap, assignments });
      expect(pendingRes.isValid).toBe(false);
      expect(pendingRes.violations.some((v) => v.code === VIOLATION_CODE.NON_CONFIRMED_GUEST_SEATED)).toBe(true);

      // 3. Force first guest requiresWarmSeating on a non-WARM table -> WARM_SEATING_VIOLATION
      const nonWarmAssign = assignments.find(
        (a) => snapshot.tables.find((t) => t.id === a.tableId)?.zone !== TABLE_ZONE.WARM,
      );
      if (nonWarmAssign) {
        const warmSnap = {
          ...snapshot,
          guests: snapshot.guests.map((g) =>
            g.id === nonWarmAssign.guestId ? { ...g, requiresWarmSeating: true } : g,
          ),
        };
        const warmRes = validator.validatePlan({ snapshot: warmSnap, assignments });
        expect(warmRes.violations.some((v) => v.code === VIOLATION_CODE.WARM_SEATING_VIOLATION)).toBe(true);
      }

      // 4. Force guest in STANDARD seat to require wheelchair -> WHEELCHAIR_VIOLATION
      const stdAssign = assignments.find((a) => a.slotType === SLOT_TYPE.STANDARD);
      if (stdAssign) {
        const wcSnap = {
          ...snapshot,
          guests: snapshot.guests.map((g) =>
            g.id === stdAssign.guestId ? { ...g, requiresWheelchair: true } : g,
          ),
        };
        const wcRes = validator.validatePlan({ snapshot: wcSnap, assignments });
        expect(wcRes.violations.some((v) => v.code === VIOLATION_CODE.WHEELCHAIR_VIOLATION)).toBe(true);
      }

      // 5. Duplicate a seat slot if at least 2 assignments exist
      if (assignments.length >= 2) {
        const dupSeatAssignments = assignments.map((a, idx) =>
          idx === 1
            ? {
                ...a,
                tableId: assignments[0].tableId,
                seatNumber: assignments[0].seatNumber,
                slotType: assignments[0].slotType,
              }
            : a,
        );
        const dupRes = validator.validatePlan({ snapshot, assignments: dupSeatAssignments });
        expect(dupRes.violations.some((v) => v.code === VIOLATION_CODE.DUPLICATE_SEAT_SLOT)).toBe(true);
      }

      // 6. Add conflict between two same-table guests if any table has >= 2 seated
      const byTable = new Map();
      for (const a of assignments) {
        const list = byTable.get(a.tableId) ?? [];
        list.push(a.guestId);
        byTable.set(a.tableId, list);
      }
      const shared = [...byTable.values()].find((list) => list.length >= 2);
      if (shared) {
        const [ga, gb] = shared;
        const conflictSnap = {
          ...snapshot,
          relationships: [
            ...snapshot.relationships.filter(
              (r) =>
                !((r.guestIdA === ga && r.guestIdB === gb) || (r.guestIdA === gb && r.guestIdB === ga)),
            ),
            makeTestRelationship(snapshot.event.id, ga, gb, RELATION_TYPE.CONFLICT),
          ],
        };
        const conflictRes = validator.validatePlan({ snapshot: conflictSnap, assignments });
        expect(conflictRes.violations.some((v) => v.code === VIOLATION_CODE.CONFLICT_SAME_TABLE)).toBe(true);
      }

      // 7. Exceed capacity of table 0 by adding extra confirmed seated guest
      const t0 = snapshot.tables[0];
      const extraGuest = makeTestGuest(snapshot.event.id, 999);
      const extraAssignments = Array.from({ length: t0.capacity + 1 }, (_, idx) =>
        makeTestAssignment({
          eventId: snapshot.event.id,
          guestId: idx === 0 ? extraGuest.id : makeTestGuest(snapshot.event.id, 900 + idx).id,
          table: t0,
          seatNumber: Math.min(t0.capacity, idx + 1),
        }),
      );
      const capGuests = extraAssignments.map((a, idx) =>
        makeTestGuest(snapshot.event.id, 900 + idx, { id: a.guestId }),
      );
      const capRes = validator.validatePlan({
        snapshot: { event: snapshot.event, families: [], tables: [t0], guests: capGuests, relationships: [] },
        assignments: extraAssignments,
      });
      expect(capRes.violations.some((v) => v.code === VIOLATION_CODE.CAPACITY_EXCEEDED)).toBe(true);
    },
  );

const weightsArb = fc.record({
  'SP-01': fc.integer({ min: 0, max: 100 }),
  'SP-02': fc.integer({ min: 0, max: 100 }),
  'SP-03': fc.integer({ min: 0, max: 100 }),
  'SP-04': fc.integer({ min: 0, max: 100 }),
  'SP-05': fc.integer({ min: 0, max: 100 }),
});

/** How the baseline differs from the plan, per guest: 0 same seat, 1 other seat, 2 other table, 3 not seated. */
const baselineChangesArb = fc.oneof(
  fc.constant([0]), // the baseline is the plan itself
  fc.array(fc.nat(3), { minLength: 2, maxLength: 20 }),
);

function baselineOf({ snapshot, assignments }, changes) {
  const { tables } = snapshot;
  return assignments.flatMap((a, i) => {
    const change = changes[i % changes.length];
    if (change === 1) return [{ ...a, seatNumber: a.seatNumber + 1 }];
    if (change === 2) return [{ ...a, tableId: tables[(tables.findIndex((t) => t.id === a.tableId) + 1) % tables.length].id }];
    return change === 3 ? [] : [a];
  });
}

/** @param {Set<string>} [partial] Collects the components that were strictly between 0 and 1. */
const keepsScoresInRange = (validator, partial = new Set()) =>
  fc.property(
    validInstanceArb,
    weightsArb,
    fc.constantFrom(OPTIMIZATION_MODE.FULL, OPTIMIZATION_MODE.INCREMENTAL),
    baselineChangesArb,
    ({ snapshot, assignments }, weights, mode, changes) => {
      const score = validator.scorePlan({
        snapshot,
        assignments,
        mode,
        weights,
        baselineAssignments: baselineOf({ snapshot, assignments }, changes),
      });
      expect(score.total).toBeGreaterThanOrEqual(0);
      expect(score.total).toBeLessThanOrEqual(100);
      for (const [id, val] of Object.entries(score.components)) {
        if (val !== null) {
          expect(val).toBeGreaterThanOrEqual(0);
          expect(val).toBeLessThanOrEqual(1);
          if (val > 0 && val < 1) partial.add(id);
        }
      }
    },
  );

const tinyTablesArb = fc.array(
  fc.record({
    capacity: fc.integer({ min: 1, max: 3 }),
    wc: fc.integer({ min: 0, max: 3 }),
    zone: fc.constantFrom(...ZONES),
  }),
  { minLength: 1, maxLength: 3 },
);
const tinyGuestsArb = (minLength) =>
  fc.array(
    fc.record({
      requiresWheelchair: fc.boolean(),
      requiresWarmSeating: fc.boolean(),
    }),
    { minLength, maxLength: 6 },
  );

const isExactWithoutConflicts = (validator) =>
  fc.property(fc.record({ tables: tinyTablesArb, guests: tinyGuestsArb(0) }), (instance) => {
    const snap = tinySnapshot(makeTestEvent(950, 'Oracle'), instance);
    const feas = validator.checkFeasibility({ snapshot: snap });
    const oracle = isBruteForceFeasible(snap);
    expect(feas.feasible).toBe(oracle);
  });

const isSoundWithConflicts = (validator) =>
  fc.property(
    fc.record({
      tables: tinyTablesArb,
      guests: tinyGuestsArb(2),
      edgeMask: fc.array(fc.boolean(), { minLength: 15, maxLength: 15 }),
    }),
    (instance) => {
      const snap = tinySnapshot(makeTestEvent(951, 'Soundness'), instance);
      const feas = validator.checkFeasibility({ snapshot: snap });
      if (feas.outcome === 'INFEASIBLE') {
        expect(isBruteForceFeasible(snap)).toBe(false);
      }
    },
  );

// ---------------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------------

describe('validator property-based tests (fast-check)', () => {
  it('accepts every valid-by-construction plan with zero violations and preserves determinism under shuffling', async () => {
    await fc.assert(acceptsValidPlans(VALIDATOR), { numRuns: 150 });
  });

  it('detects injected single-constraint mutations on valid instances', async () => {
    await fc.assert(detectsMutations(VALIDATOR), { numRuns: 150 });
  });

  it('always produces scores in [0, 100] and components in [0, 1] or null for any integer weights 0..100', async () => {
    const partial = new Set();
    await fc.assert(keepsScoresInRange(VALIDATOR, partial), { numRuns: 150 });
    // Guard against a vacuous property: no component may be covered by its trivial values (null, 0, 1) only.
    expect([...partial].sort()).toEqual(['SP-01', 'SP-02', 'SP-03', 'SP-04', 'SP-05']);
  });

  it('confirms F1-F5 exactness against brute-force solver on tiny conflict-free instances (ARCHITECTURE §7.1)', async () => {
    await fc.assert(isExactWithoutConflicts(VALIDATOR), { numRuns: 250 });
  });

  it('confirms F1-F8 soundness with conflicts: INFEASIBLE implies brute-force finds no solution', async () => {
    await fc.assert(isSoundWithConflicts(VALIDATOR), { numRuns: 250 });
  });
});

/** Every multiset of at most `max` kinds. */
function* multisets(kinds, max, from = 0) {
  yield [];
  for (let k = from; max > 0 && k < kinds.length; k++) {
    for (const rest of multisets(kinds, max - 1, k)) yield [kinds[k], ...rest];
  }
}

describe('F1-F5 exactness, exhaustively', () => {
  it('agrees with brute force on every conflict-free instance of at most 2 tables with 3 seats and 5 guests', () => {
    const tableKinds = [1, 2, 3].flatMap((capacity) =>
      [0, 1, 2, 3]
        .filter((wc) => wc <= capacity)
        .flatMap((wc) => [TABLE_ZONE.WARM, TABLE_ZONE.NEUTRAL].map((zone) => ({ capacity, wc, zone }))),
    );
    const guestKinds = [false, true].flatMap((requiresWheelchair) =>
      [false, true].map((requiresWarmSeating) => ({ requiresWheelchair, requiresWarmSeating })),
    );
    const event = makeTestEvent(952, 'Exhaustive');
    const wrong = [];
    const decidedBy = new Map();
    const inventedWarmth = [];
    for (const tables of multisets(tableKinds, 2)) {
      for (const guests of multisets(guestKinds, 5)) {
        const snapshot = tinySnapshot(event, { tables, guests });
        const { feasible, blockers } = checkFeasibility({ snapshot });
        if (feasible !== isBruteForceFeasible(snapshot)) wrong.push({ tables, guests, blockers });
        const failed = blockers.map((b) => b.check).join(' ');
        // If nobody needs warmth, the missing seats are of another kind.
        if (/F[345]/.test(failed) && !guests.some((g) => g.requiresWarmSeating)) inventedWarmth.push({ tables, guests, failed });
        decidedBy.set(failed, (decidedBy.get(failed) ?? 0) + 1);
      }
    }
    expect(wrong.slice(0, 3)).toEqual([]);
    expect(inventedWarmth.slice(0, 3)).toEqual([]);
    // Random instances rarely depend on one check alone. Here each check decides some instances on its
    // own, so losing any of them is noticed. Only F3 never does: whenever it fails, F5 fails too.
    for (const check of ['F1', 'F2', 'F4', 'F5']) expect(decidedBy.get(check) ?? 0, check).toBeGreaterThan(0);
    expect([...decidedBy.keys()].filter((failed) => failed.includes('F3') && !failed.includes('F5'))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// Regression: the five properties used to pass whatever they found, because nothing awaited them
// ---------------------------------------------------------------------------------------------

const neverReports = (code) => ({
  validatePlan: (params) => {
    const result = validatePlan(params);
    const violations = result.violations.filter((v) => v.code !== code);
    return { ...result, violations, isValid: violations.length === 0 };
  },
});
const withComponent = (id, change) => ({
  scorePlan: (params) => {
    const result = scorePlan(params);
    const value = result.components[id];
    return { ...result, components: { ...result.components, [id]: value === null ? null : change(value) } };
  },
});
const withBlockers = (isBlocker) => ({
  checkFeasibility: (params) => {
    const result = checkFeasibility(params);
    const blockers = result.checks.filter(isBlocker);
    const feasible = blockers.length === 0;
    return { ...result, blockers, feasible, outcome: feasible ? 'FEASIBLE' : 'INFEASIBLE' };
  },
});

const BROKEN_VALIDATORS = [
  ['rejects valid plans', acceptsValidPlans, { validatePlan: (params) => ({ ...validatePlan(params), isValid: false }) }],
  [
    'depends on the input order',
    acceptsValidPlans,
    { validatePlan: (params) => ({ ...validatePlan(params), firstGuestId: params.assignments[0]?.guestId }) },
  ],
  ...[
    VIOLATION_CODE.UNSEATED_CONFIRMED_GUEST,
    VIOLATION_CODE.NON_CONFIRMED_GUEST_SEATED,
    VIOLATION_CODE.WARM_SEATING_VIOLATION,
    VIOLATION_CODE.WHEELCHAIR_VIOLATION,
    VIOLATION_CODE.DUPLICATE_SEAT_SLOT,
    VIOLATION_CODE.CONFLICT_SAME_TABLE,
    VIOLATION_CODE.CAPACITY_EXCEEDED,
  ].map((code) => [`never reports ${code}`, detectsMutations, neverReports(code)]),
  [
    'adds 1 to every total score',
    keepsScoresInRange,
    { scorePlan: (params) => { const result = scorePlan(params); return { ...result, total: result.total + 1 }; } },
  ],
  ['counts every friend pair twice (SP-02)', keepsScoresInRange, withComponent('SP-02', (x) => 2 * x)],
  ['does not cap table utilization (SP-04)', keepsScoresInRange, withComponent('SP-04', (x) => x / 0.6)],
  ['gives negative points for moved guests (SP-05)', keepsScoresInRange, withComponent('SP-05', (x) => 2 * x - 1)],
  ['ignores F1', isExactWithoutConflicts, withBlockers((c) => c.status === 'FAILED' && c.check !== 'F1')],
  ...['F6', 'F7', 'F8'].map((id) => [
    `wants one table too many in ${id}`,
    isSoundWithConflicts,
    withBlockers((c) => c.status === 'FAILED' || (c.check === id && c.required > 0 && c.required === c.available)),
  ]),
];

describe('the properties fail on a validator that', () => {
  it.each(BROKEN_VALIDATORS)('%s', async (_, property, broken) => {
    await expect(async () => {
      await fc.assert(property({ ...VALIDATOR, ...broken }), { seed: 20261218, numRuns: 150, endOnFailure: true });
    }).rejects.toMatchObject({
      message: expect.stringContaining('Property failed after'),
      cause: expect.objectContaining({ name: 'AssertionError' }), // a wrong answer, not a crash
    });
  });
});
