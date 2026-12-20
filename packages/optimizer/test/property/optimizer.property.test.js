/**
 * Category F — fast-check property tests. Oracles are independent of the optimizer: the validator
 * (`validatePlan`, `scorePlan`, constraint registry) and an exhaustive brute-force feasibility search
 * written directly from the hard-constraint definitions.
 *
 * `fc.assert` returns a promise (fast-check 5), so it must be awaited: otherwise a failing property is
 * reported as an unhandled rejection and its test still counts as passed.
 */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { FEASIBILITY_CHECK_ID } from '@shaadi/domain';
import { scorePlan, validatePlan } from '@shaadi/validator';
import { runAnnealing } from '../../src/annealing.js';
import { optimizeSeating, reoptimizeSeating } from '../../src/index.js';
import { LEGALITY, LEGALITY_NAMES, fastLegality, registryViolation } from '../../src/legality.js';
import { proposeFamilyBlock, proposeRelocate, proposeSwap } from '../../src/moves.js';
import { Mulberry32 } from '../../src/prng.js';
import { DECLINED, DRAFT_PRONE, NEUTRAL, PENDING, WARM, buildScenario, frozenClock, planFromPlacement, shuffled } from '../helpers/builders.js';
import { expectExplained } from '../helpers/explanations.js';
import {
  buildHarness,
  constructComplete,
  materialize,
  materializeTableLevel,
  oracleScore,
  randomWalk,
  stateFingerprint,
} from '../helpers/harness.js';

const TINY_BUDGET = { restarts: 2, iterationsPerRestart: 300, incrementalIterations: 300, plateauIterations: 200, maxRepairSteps: 2000 };
const SLOTS = 30;

// ---------------------------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------------------------

/**
 * Feasible-by-construction weddings: a valid plan is planted first (wheelchair users only in
 * wheelchair seats, warm guests only at WARM tables, conflicts only across tables), then guests,
 * relationships, non-confirmed guests and (optionally) locks from the planted plan are derived.
 */
const plantedInstances = ({ fill = fc.array(fc.boolean(), { minLength: SLOTS, maxLength: SLOTS }), conflicts = { maxLength: 14 } } = {}) => fc
  .record({
    tables: fc.array(
      fc.record({
        capacity: fc.integer({ min: 2, max: 6 }),
        wc: fc.integer({ min: 0, max: 2 }),
        zone: fc.constantFrom(WARM, NEUTRAL, DRAFT_PRONE),
      }),
      { minLength: 2, maxLength: 5 },
    ),
    fill,
    traits: fc.array(
      fc.record({
        wc: fc.boolean(),
        warm: fc.boolean(),
        pref: fc.constantFrom(null, WARM, NEUTRAL, DRAFT_PRONE),
        family: fc.integer({ min: -1, max: 3 }),
      }),
      { minLength: SLOTS, maxLength: SLOTS },
    ),
    conflicts: fc.array(fc.tuple(fc.nat(SLOTS - 1), fc.nat(SLOTS - 1)), conflicts),
    friends: fc.array(fc.tuple(fc.nat(SLOTS - 1), fc.nat(SLOTS - 1), fc.integer({ min: 1, max: 3 })), { maxLength: 14 }),
    extras: fc.array(fc.constantFrom(PENDING, DECLINED), { maxLength: 3 }),
    locks: fc.option(fc.array(fc.boolean(), { minLength: SLOTS, maxLength: SLOTS }), { nil: null }),
    seed: fc.integer({ min: 0, max: 0xffffffff }),
  })
  .map((raw) => {
    const tables = raw.tables.map((t) => ({ capacity: t.capacity, wheelchairSlots: Math.min(t.wc, t.capacity), zone: t.zone }));
    const guests = [];
    const placement = {};
    let slot = 0;
    tables.forEach((table, t) => {
      for (let seat = 1; seat <= table.capacity; seat++, slot++) {
        if (!raw.fill[slot % SLOTS]) continue;
        const trait = raw.traits[slot % SLOTS];
        placement[guests.length] = [t, seat];
        guests.push({
          wc: trait.wc && seat <= table.wheelchairSlots,
          warm: trait.warm && table.zone === WARM,
          pref: trait.pref,
          family: trait.family >= 0 ? trait.family : null,
        });
      }
    });
    const seatedCount = guests.length;
    for (const rsvp of raw.extras) guests.push({ rsvp, family: null });
    const n = guests.length;
    const used = new Set();
    const pairKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);
    const conflicts = [];
    for (const [x, y] of raw.conflicts) {
      if (n < 2) break;
      const a = x % n;
      const b = y % n;
      if (a === b || used.has(pairKey(a, b))) continue;
      if (a < seatedCount && b < seatedCount && placement[a][0] === placement[b][0]) continue;
      used.add(pairKey(a, b));
      conflicts.push([a, b]);
    }
    const friends = [];
    for (const [x, y, p] of raw.friends) {
      if (n < 2) break;
      const a = x % n;
      const b = y % n;
      if (a === b || used.has(pairKey(a, b))) continue;
      used.add(pairKey(a, b));
      friends.push([a, b, p]);
    }
    const scenario = buildScenario({ tables, guests, conflicts, friends, families: 4 });
    const locked = raw.locks ? Object.keys(placement).map(Number).filter((g) => raw.locks[g % SLOTS]) : [];
    const plan = planFromPlacement(scenario, placement, { locked });
    return { scenario, plan, locked, seed: raw.seed, seatedCount };
  });

const plantedArb = plantedInstances();

/** Difficult but feasible: every seat is taken and conflicts are dense. */
const tightArb = plantedInstances({ fill: fc.constant(new Array(SLOTS).fill(true)), conflicts: { minLength: 30, maxLength: 90 } });

/** Exactly one valid plan, which greedy placement and repair miss: without a repair budget the search fails. */
const uniquePlanInstance = (() => {
  const scenario = buildScenario({
    tables: [{ capacity: 4 }, { capacity: 2, wheelchairSlots: 1, zone: WARM }],
    guests: [{}, { pref: WARM }, { pref: WARM }, {}, {}],
    conflicts: [[0, 4], [4, 2], [1, 4], [0, 3]],
  });
  return { scenario, plan: planFromPlacement(scenario, { 0: 0, 1: 0, 2: 0, 3: 1, 4: 1 }), locked: [], seed: 1, seatedCount: 5 };
})();

/** Tiny arbitrary instances (not necessarily feasible) for the brute-force comparison. */
const tinyArb = fc
  .record({
    tables: fc.array(
      fc.record({ capacity: fc.integer({ min: 1, max: 4 }), wc: fc.integer({ min: 0, max: 2 }), zone: fc.constantFrom(WARM, NEUTRAL) }),
      { minLength: 1, maxLength: 3 },
    ),
    guests: fc.array(fc.record({ wc: fc.integer({ min: 0, max: 5 }), warm: fc.integer({ min: 0, max: 3 }) }), { minLength: 1, maxLength: 7 }),
    edges: fc.array(fc.tuple(fc.nat(6), fc.nat(6)), { maxLength: 8 }),
  })
  .map((raw) => {
    const tables = raw.tables.map((t) => ({ capacity: t.capacity, wheelchairSlots: Math.min(t.wc, t.capacity), zone: t.zone }));
    const guests = raw.guests.map((g) => ({ wc: g.wc === 0, warm: g.warm === 0 }));
    const n = guests.length;
    const seen = new Set();
    const conflicts = [];
    for (const [x, y] of raw.edges) {
      const a = x % n;
      const b = y % n;
      const key = a < b ? `${a}-${b}` : `${b}-${a}`;
      if (a === b || seen.has(key)) continue;
      seen.add(key);
      conflicts.push([a, b]);
    }
    return buildScenario({ tables, guests, conflicts });
  });

/** Exhaustive table-level feasibility (HC-01..HC-04; seats are then always assignable), no locks. */
function bruteForceFeasible(snapshot) {
  const guests = snapshot.guests.filter((g) => g.rsvpStatus === 'CONFIRMED');
  const conflict = new Set(
    snapshot.relationships.filter((r) => r.type === 'CONFLICT').flatMap((r) => [`${r.guestIdA}|${r.guestIdB}`, `${r.guestIdB}|${r.guestIdA}`]),
  );
  const at = snapshot.tables.map(() => []);
  const place = (i) => {
    if (i === guests.length) return true;
    const g = guests[i];
    for (let t = 0; t < snapshot.tables.length; t++) {
      const table = snapshot.tables[t];
      if (at[t].length >= table.capacity) continue;
      if (g.requiresWarmSeating && table.zone !== WARM) continue;
      if (g.requiresWheelchair && at[t].filter((h) => h.requiresWheelchair).length >= table.wheelchairSlots) continue;
      if (at[t].some((h) => conflict.has(`${g.id}|${h.id}`))) continue;
      at[t].push(g);
      if (place(i + 1)) return true;
      at[t].pop();
    }
    return false;
  };
  return place(0);
}

/**
 * Every check a SUCCEEDED result must pass, including explanation coverage (AC-14).
 * @returns {number} Number of guests that carry the generic fallback explanation.
 */
function expectValid(snapshot, result, { mode = 'FULL', baselineAssignments } = {}) {
  expect(result.outcome).toBe('SUCCEEDED');
  const weights = result.scoreBreakdown.weights;
  const validation = validatePlan({ snapshot, assignments: result.assignments, mode, weights, baselineAssignments });
  expect(validation.violations).toEqual([]);
  const confirmed = snapshot.guests.filter((g) => g.rsvpStatus === 'CONFIRMED').map((g) => g.id).sort();
  const seated = result.assignments.map((a) => a.guestId);
  expect([...seated].sort()).toEqual(confirmed);
  expect(result.scoreBreakdown).toEqual(scorePlan({ snapshot, assignments: result.assignments, mode, weights, baselineAssignments }));
  expect(result.scoreBreakdown.total).toBeGreaterThanOrEqual(result.initialScore.total);
  expect(result.scoreBreakdown.total).toBeGreaterThanOrEqual(0);
  expect(result.scoreBreakdown.total).toBeLessThanOrEqual(100);
  return expectExplained({ snapshot, assignments: result.assignments, baselineAssignments });
}

/** OD-09: INFEASIBLE is an F1–F8 proof made before any search; a search that fails is NO_SOLUTION_FOUND. */
function expectOutcomeContract(result) {
  if (result.outcome === 'INFEASIBLE') {
    expect(result.feasibility.outcome).toBe('INFEASIBLE');
    expect(result.blockers.length).toBeGreaterThan(0);
    for (const blocker of result.blockers) expect(Object.values(FEASIBILITY_CHECK_ID)).toContain(blocker.check);
    expect([result.construction, result.diagnostics, result.restarts]).toEqual([null, null, []]);
  } else if (result.outcome === 'NO_SOLUTION_FOUND') {
    expect(result.feasibility.outcome).toBe('FEASIBLE');
    expect(result.blockers).toEqual([]);
    expect(result.construction).not.toBeNull();
    expect(result.diagnostics.searchCompleted).toBeTypeOf('boolean');
  }
}

const options = (seed) => ({ seed, budget: TINY_BUDGET, now: frozenClock });

// ---------------------------------------------------------------------------------------------
// Properties on the public API
// ---------------------------------------------------------------------------------------------

describe('optimizer properties (public API)', () => {
  it('every success satisfies HC-01..HC-07, seats each confirmed guest exactly once (no one else) and keeps valid locks', async () => {
    const seen = { locks: 0, conflicts: 0, wheelchair: 0, warm: 0, nonConfirmed: 0, tenPlusGuests: 0, fallback: 0 };
    await fc.assert(
      fc.property(plantedArb, ({ scenario, plan, locked, seed, seatedCount }) => {
        const s = scenario.snapshot;
        seen.locks += locked.length > 0 ? 1 : 0;
        seen.conflicts += s.relationships.some((r) => r.type === 'CONFLICT') ? 1 : 0;
        seen.wheelchair += s.guests.some((g) => g.requiresWheelchair) ? 1 : 0;
        seen.warm += s.guests.some((g) => g.requiresWarmSeating) ? 1 : 0;
        seen.nonConfirmed += s.guests.length > seatedCount ? 1 : 0;
        seen.tenPlusGuests += seatedCount >= 10 ? 1 : 0;
        const baseline = locked.length > 0 ? plan : undefined;
        const result = optimizeSeating({ snapshot: scenario.snapshot, baselineAssignments: baseline, options: options(seed) });
        seen.fallback += expectValid(scenario.snapshot, result, { baselineAssignments: baseline }) > 0 ? 1 : 0;
        const byGuest = new Map(result.assignments.map((a) => [a.guestId, a]));
        for (const lock of plan.filter((a) => a.isLocked)) {
          expect(byGuest.get(lock.guestId)).toMatchObject({ tableId: lock.tableId, seatNumber: lock.seatNumber, isLocked: true });
        }
      }),
      { numRuns: 150 },
    );
    // Guard against a vacuous property: the generator must exercise every feature.
    for (const [feature, count] of Object.entries(seen)) expect(count, feature).toBeGreaterThan(5);
  });

  it('identical input gives identical output, whatever the input order', async () => {
    await fc.assert(
      fc.property(plantedArb, fc.integer({ min: 1, max: 1000 }), ({ scenario, plan, locked, seed }, shuffleSeed) => {
        const baseline = locked.length > 0 ? plan : undefined;
        const a = optimizeSeating({ snapshot: scenario.snapshot, baselineAssignments: baseline, options: options(seed) });
        const b = optimizeSeating({ snapshot: scenario.snapshot, baselineAssignments: baseline, options: options(seed) });
        expect(b).toEqual(a);
        const s = scenario.snapshot;
        const reordered = {
          event: s.event,
          families: shuffled(s.families, shuffleSeed),
          guests: shuffled(s.guests, shuffleSeed + 1),
          tables: shuffled(s.tables, shuffleSeed + 2),
          relationships: shuffled(s.relationships, shuffleSeed + 3),
        };
        const c = optimizeSeating({ snapshot: reordered, baselineAssignments: baseline && shuffled(baseline, shuffleSeed), options: options(seed) });
        expect(c).toEqual(a);
      }),
      { numRuns: 60 },
    );
  });

  it('agrees with brute force: feasible ⇒ SUCCEEDED; INFEASIBLE or NO_SOLUTION_FOUND ⇒ no valid plan exists', async () => {
    const outcomes = {};
    await fc.assert(
      fc.property(tinyArb, ({ snapshot }) => {
        const result = optimizeSeating({ snapshot, options: options(1) });
        outcomes[result.outcome] = (outcomes[result.outcome] ?? 0) + 1;
        expectOutcomeContract(result);
        const feasible = bruteForceFeasible(snapshot);
        if (feasible) {
          expectValid(snapshot, result);
        } else {
          expect(['INFEASIBLE', 'NO_SOLUTION_FOUND']).toContain(result.outcome);
          if (result.outcome === 'NO_SOLUTION_FOUND') expect(result.diagnostics.searchCompleted).toBe(true);
        }
      }),
      { numRuns: 400 },
    );
    expect(outcomes.SUCCEEDED).toBeGreaterThan(0);
    expect((outcomes.INFEASIBLE ?? 0) + (outcomes.NO_SOLUTION_FOUND ?? 0)).toBeGreaterThan(0);
  });

  it('difficult but feasible input (full tables, dense conflicts) is never called infeasible, and every seated guest is explained', async () => {
    const seen = { succeeded: 0, outOfBudget: 0, fallback: 0 };
    await fc.assert(
      fc.property(tightArb, fc.constantFrom(0, 2000), ({ scenario, plan, locked, seed }, maxRepairSteps) => {
        const baselineAssignments = locked.length > 0 ? plan : undefined;
        const result = optimizeSeating({
          snapshot: scenario.snapshot,
          baselineAssignments,
          options: { ...options(seed), budget: { ...TINY_BUDGET, maxRepairSteps } },
        });
        expectOutcomeContract(result);
        if (result.outcome === 'SUCCEEDED') {
          seen.succeeded += 1;
          seen.fallback += expectValid(scenario.snapshot, result, { baselineAssignments }) > 0 ? 1 : 0;
        } else {
          // A valid plan exists, so only an exhausted budget may end the search, and it must say so.
          seen.outOfBudget += 1;
          expect(result.outcome).toBe('NO_SOLUTION_FOUND');
          expect(result.diagnostics.searchCompleted).toBe(false);
        }
      }),
      // Random tight instances rarely exhaust the budget, so the examples make sure both endings occur.
      { numRuns: 150, examples: [[uniquePlanInstance, 0], [uniquePlanInstance, 2000]] },
    );
    expect(seen.outOfBudget).toBeGreaterThan(0);
    expect(seen.succeeded).toBeGreaterThan(5);
    expect(seen.fallback).toBeGreaterThan(5);
  });

  it('incremental re-optimization after declines always succeeds, keeps valid locks and keeps every retained guest valid', async () => {
    await fc.assert(
      fc.property(plantedArb, fc.array(fc.boolean(), { minLength: SLOTS, maxLength: SLOTS }), ({ scenario, plan, seed }, declineMask) => {
        const active = optimizeSeating({ snapshot: scenario.snapshot, baselineAssignments: plan.some((a) => a.isLocked) ? plan : undefined, options: options(seed) });
        expect(active.outcome).toBe('SUCCEEDED');
        const declined = new Set(active.assignments.filter((a, i) => !a.isLocked && declineMask[i % SLOTS]).map((a) => a.guestId));
        const snapshot = {
          ...scenario.snapshot,
          event: { ...scenario.snapshot.event, dataVersion: 2 },
          guests: scenario.snapshot.guests.map((g) => (declined.has(g.id) ? { ...g, rsvpStatus: DECLINED } : g)),
        };
        const result = reoptimizeSeating({ snapshot, baselineAssignments: active.assignments, options: options(seed) });
        expectValid(snapshot, result, { mode: 'INCREMENTAL', baselineAssignments: active.assignments });
        expect(result.retention.requeued).toEqual([]);
        expect(result.retention.pruned.length).toBe(declined.size);
        expect(result.diff.summary.removed).toBe(declined.size);
        const byGuest = new Map(result.assignments.map((a) => [a.guestId, a]));
        for (const lock of active.assignments.filter((a) => a.isLocked)) {
          expect(byGuest.get(lock.guestId)).toMatchObject({ tableId: lock.tableId, seatNumber: lock.seatNumber });
        }
      }),
      { numRuns: 80 },
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Properties on the solver internals (independent oracles: validator and registry)
// ---------------------------------------------------------------------------------------------

/** Harness on a planted instance, already holding a complete valid assignment. */
function plantedHarness({ scenario, plan, locked }, { mode = 'FULL' } = {}) {
  const baselineAssignments = locked.length > 0 || mode === 'INCREMENTAL' ? plan : undefined;
  const h = buildHarness(scenario.snapshot, { mode, baselineAssignments });
  constructComplete(h);
  return h;
}

const PROPOSERS = [
  (h, rng) => proposeRelocate(h.state, rng, h.move),
  (h, rng) => proposeSwap(h.state, rng, h.move),
  (h, rng) => proposeFamilyBlock(h.state, rng, h.move, h.scratchA, h.scratchB),
];

describe('solver-state properties', () => {
  it('incremental score of every move kind equals a full validator recomputation', async () => {
    await fc.assert(
      fc.property(plantedArb, fc.constantFrom('FULL', 'INCREMENTAL'), (instance, mode) => {
        const h = plantedHarness(instance, { mode });
        const rng = new Mulberry32(instance.seed);
        randomWalk(h, rng, 50);
        for (let i = 0; i < 40; i++) {
          if (!PROPOSERS[i % 3](h, rng)) continue;
          if (fastLegality(h.state, h.move) !== LEGALITY.LEGAL || registryViolation(h.state, h.move)) continue;
          const predicted = h.state.evaluate(h.move);
          h.state.commit(h.move);
          // FULL: exact score of the real plan. INCREMENTAL: SP-05 under the documented proxy semantics.
          const assignments = mode === 'FULL' ? materialize(h, h.state.tableOf) : materializeTableLevel(h, h.state.tableOf);
          expect(predicted).toBeCloseTo(oracleScore(h, assignments).total, 9);
        }
      }),
      { numRuns: 120 },
    );
  });

  it('the fast pre-screen and the constraint registry agree on every move, and neither mutates the state', async () => {
    const codes = new Map();
    await fc.assert(
      fc.property(plantedArb, fc.array(fc.tuple(fc.nat(60), fc.nat(10), fc.nat(60), fc.nat(10)), { minLength: 40, maxLength: 40 }), (instance, raw) => {
        const h = plantedHarness(instance);
        const { G, T } = h.model;
        if (G === 0) return;
        for (const [g1, t1, g2, t2] of raw) {
          const a = g1 % G;
          const b = g2 % G;
          h.move.reset().add(a, t1 % T);
          if (b !== a && g2 % 3 !== 0) h.move.add(b, t2 % T);
          const before = stateFingerprint(h.state);
          const code = fastLegality(h.state, h.move);
          const violation = registryViolation(h.state, h.move);
          codes.set(LEGALITY_NAMES[code], (codes.get(LEGALITY_NAMES[code]) ?? 0) + 1);
          expect(stateFingerprint(h.state)).toEqual(before);
          if (code === LEGALITY.LEGAL) {
            expect(violation).toBeNull();
            // Accepted moves keep the full validator happy (HC-01..HC-07 after Phase 3).
            h.state.apply(h.move);
            expect(validatePlan({ snapshot: h.snapshot, assignments: materialize(h, h.state.tableOf) }).violations).toEqual([]);
          } else {
            expect(violation?.constraintId).toBe(LEGALITY_NAMES[code] === 'LOCKED' ? 'LOCK' : LEGALITY_NAMES[code]);
            // A rejected move — including after a speculative evaluate() — leaves no trace.
            h.state.evaluate(h.move);
            h.state.propValid = false;
            expect(stateFingerprint(h.state)).toEqual(before);
          }
          expect(h.state.verify({ requireComplete: true })).toEqual([]);
        }
      }),
      { numRuns: 100 },
    );
    for (const name of ['LEGAL', 'LOCKED', 'HC-01', 'HC-02', 'HC-03', 'HC-04']) expect(codes.get(name) ?? 0, name).toBeGreaterThan(0);
  });

  it('annealing never loses feasibility and its best score never gets worse than any state it accepted', async () => {
    await fc.assert(
      fc.property(plantedArb, fc.double({ min: 0, max: 5, noNaN: true }), (instance, T0) => {
        const h = plantedHarness(instance);
        const accepted = [];
        let bestSoFar = h.state.total();
        const bestTableOf = new Int32Array(h.model.G);
        const run = runAnnealing(h.state, {
          rng: new Mulberry32(instance.seed),
          iterations: 400,
          plateauIterations: 10_000,
          T0,
          Tmin: T0 / 100,
          thresholds: h.thresholds,
          now: () => 0,
          deadline: Infinity,
          move: h.move,
          scratchA: h.scratchA,
          scratchB: h.scratchB,
          bestTableOf,
          onAccept: (state) => {
            const total = state.total();
            accepted.push(total);
            bestSoFar = Math.max(bestSoFar, total);
            expect(state.verify({ requireComplete: true })).toEqual([]);
          },
        });
        expect(run.bestScore).toBeGreaterThanOrEqual(run.initialScore);
        expect(run.bestScore).toBeCloseTo(bestSoFar, 12);
        h.state.load(bestTableOf);
        expect(h.state.total()).toBeCloseTo(run.bestScore, 9);
        expect(validatePlan({ snapshot: h.snapshot, assignments: materialize(h, bestTableOf) }).violations).toEqual([]);
      }),
      { numRuns: 100 },
    );
  });
});
