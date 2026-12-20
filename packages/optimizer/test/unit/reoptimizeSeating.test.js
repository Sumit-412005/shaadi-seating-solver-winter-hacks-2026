/**
 * Category E — incremental re-optimization (`reoptimizeSeating`, FR-10, ARCHITECTURE.md §9):
 * AC-06 churn on the sample wedding, invalidated locks, newly confirmed guests that need repair,
 * stale baselines, capacity surges, input immutability and the PlanDiff.
 */
import { describe, expect, it } from 'vitest';
import { InputValidationError, generateSampleWedding } from '@shaadi/domain';
import { scorePlan, validatePlan } from '@shaadi/validator';
import { OPTIMIZER_OUTCOME, optimizeSeating, reoptimizeSeating } from '../../src/index.js';
import { DECLINED, FAST_BUDGET, PENDING, WARM, buildScenario, frozenClock, planFromPlacement } from '../helpers/builders.js';
import { expectExplained } from '../helpers/explanations.js';
import { richScenario, rsvpChurnScenario } from '../helpers/scenarios.js';

const FAST = { budget: FAST_BUDGET, now: frozenClock };

function expectValidPlan(snapshot, result, baselineAssignments, mode = 'INCREMENTAL') {
  expect(result.outcome).toBe(OPTIMIZER_OUTCOME.SUCCEEDED);
  const weights = result.scoreBreakdown.weights;
  expect(validatePlan({ snapshot, assignments: result.assignments, mode, weights, baselineAssignments }).violations).toEqual([]);
  const confirmed = snapshot.guests.filter((g) => g.rsvpStatus === 'CONFIRMED').map((g) => g.id).sort();
  expect(result.assignments.map((a) => a.guestId).sort()).toEqual(confirmed);
  expect(result.scoreBreakdown).toEqual(scorePlan({ snapshot, assignments: result.assignments, mode, weights, baselineAssignments }));
  expect(result.scoreBreakdown.total).toBeGreaterThanOrEqual(result.initialScore.total);
  expectExplained({ snapshot, assignments: result.assignments, baselineAssignments });
}

/** Churn recomputed independently from the raw assignments. */
function churnOf(baseline, assignments) {
  const before = new Map(baseline.map((a) => [a.guestId, a.tableId]));
  let both = 0;
  let moved = 0;
  for (const a of assignments) {
    if (!before.has(a.guestId)) continue;
    both += 1;
    if (before.get(a.guestId) !== a.tableId) moved += 1;
  }
  return { both, moved, rate: both === 0 ? 0 : moved / both };
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

const bump = (snapshot, changes = {}) => ({
  ...snapshot,
  ...changes,
  event: { ...snapshot.event, dataVersion: snapshot.event.dataVersion + 1 },
});

describe('reoptimizeSeating — AC-06 RSVP churn on the 400-guest sample wedding', () => {
  it('keeps >= 90% of unaffected guests at their baseline table and every valid lock unchanged', () => {
    const sample = generateSampleWedding({ seed: 20261218 });
    const active = optimizeSeating({ snapshot: sample });
    expect(active.outcome).toBe('SUCCEEDED');
    const churn = rsvpChurnScenario(sample, active.assignments);
    expect(churn.lockedIds.size).toBe(7);

    const result = reoptimizeSeating({
      snapshot: churn.snapshot,
      baselineAssignments: churn.baseline,
      baselinePlan: { id: 'pln_active', inputDataVersion: sample.event.dataVersion },
    });
    expectValidPlan(churn.snapshot, result, churn.baseline);

    const baseTable = new Map(churn.baseline.map((a) => [a.guestId, a.tableId]));
    const unaffected = result.assignments.filter((a) => baseTable.has(a.guestId));
    expect(unaffected).toHaveLength(395);
    const kept = unaffected.filter((a) => a.tableId === baseTable.get(a.guestId)).length;
    expect(kept / unaffected.length).toBeGreaterThanOrEqual(0.9);

    const byGuest = new Map(result.assignments.map((a) => [a.guestId, a]));
    for (const lock of churn.baseline.filter((a) => a.isLocked)) {
      expect(byGuest.get(lock.guestId)).toMatchObject({ tableId: lock.tableId, seatNumber: lock.seatNumber, isLocked: true });
    }

    expect(result.diff.summary).toMatchObject({ added: 4, removed: 5, unlockedDueToInvalidity: [] });
    expect([...result.diff.details.added].sort()).toEqual([...churn.newlyConfirmedIds].sort());
    expect([...result.diff.details.removed].sort()).toEqual([...churn.declinedIds].sort());
    expect(result.diff.summary.churnRate).toBeCloseTo(churnOf(churn.baseline, result.assignments).rate, 12);
    expect([...result.retention.pruned].sort()).toEqual([...churn.declinedIds].sort());
    expect([...result.retention.newlyPlaced].sort()).toEqual([...churn.newlyConfirmedIds].sort());
    expect(result.retention.lockedPinned).toBe(7);
    expect(result.baseline).toEqual({ planId: 'pln_active', inputDataVersion: 1, currentDataVersion: 2, stale: true });
    expect(result.scoreBreakdown.weights['SP-05']).toBe(30);
    expect(result.scoreBreakdown.components['SP-05']).toBeGreaterThan(0.9);
    expect(result.planFields).toMatchObject({ sourceMode: 'INCREMENTAL', parentPlanId: 'pln_active', inputDataVersion: 2 });
    expect(result.planFields.diffSummary).toEqual(result.diff.summary);
    // NFR-02 (INCREMENTAL p95 <= 1.5 s) — local wall clock, recorded in DEVELOPMENT_LOG.md.
    expect(result.solverRun.computeMs).toBeLessThan(1500);
  });

  it('the INCREMENTAL annealing pass improves a baseline that is not locally optimal', () => {
    // Regression guard for the M4 calibration finding: with a hot start the incremental pass drifted
    // away from the baseline (every move costs SP-05) and never found an improvement.
    const sample = generateSampleWedding({ seed: 20261218 });
    const constructedOnly = optimizeSeating({ snapshot: sample, options: { budget: { iterationsPerRestart: 0 } } });
    const churn = rsvpChurnScenario(sample, constructedOnly.assignments);
    const result = reoptimizeSeating({ snapshot: churn.snapshot, baselineAssignments: churn.baseline });
    expectValidPlan(churn.snapshot, result, churn.baseline);
    expect(result.restarts[0].bestImprovements).toBeGreaterThan(0);
    expect(result.scoreBreakdown.total).toBeGreaterThan(result.initialScore.total + 1);
  });
});

describe('reoptimizeSeating — repair, locks and staleness', () => {
  it('re-seats a newly confirmed wheelchair + warm guest through a two-step repair chain', () => {
    const scenario = buildScenario({
      tables: [{ capacity: 2, wheelchairSlots: 1, zone: WARM }, { capacity: 2 }, { capacity: 2, zone: WARM }],
      guests: [{ warm: true }, { warm: true }, { warm: true }, {}, { wc: true, warm: true, rsvp: PENDING }],
    });
    const baseline = planFromPlacement(scenario, { 0: 0, 1: 0, 2: 2, 3: 2 });
    const guests = scenario.snapshot.guests.map((g, i) => (i === 4 ? { ...g, rsvpStatus: 'CONFIRMED' } : g));
    const snapshot = bump(scenario.snapshot, { guests });
    const result = reoptimizeSeating({ snapshot, baselineAssignments: baseline, options: FAST });
    expectValidPlan(snapshot, result, baseline);
    expect(result.construction.chainRepairs).toBe(1);
    expect(result.retention.newlyPlaced).toEqual([scenario.guestIds[4]]);
    const placed = result.assignments.find((a) => a.guestId === scenario.guestIds[4]);
    expect([placed.tableId, placed.slotType]).toEqual([scenario.tableIds[0], 'WHEELCHAIR']);
    expect(result.diff.summary.added).toBe(1);
  });

  it('falls back to backtracking when a new conflict blocks the only possible table, and reports an exhausted budget', () => {
    const scenario = buildScenario({
      tables: [{ capacity: 3, zone: WARM }, { capacity: 3 }],
      guests: [{}, {}, { warm: true, rsvp: PENDING }],
    });
    const baseline = planFromPlacement(scenario, { 0: 0, 1: 0 });
    const withConflicts = buildScenario({
      tables: [{ capacity: 3, zone: WARM }, { capacity: 3 }],
      guests: [{}, {}, { warm: true }],
      conflicts: [[2, 0], [2, 1]],
    });
    const snapshot = bump(withConflicts.snapshot);
    const result = reoptimizeSeating({ snapshot, baselineAssignments: baseline, options: FAST });
    expectValidPlan(snapshot, result, baseline);
    expect(result.construction.usedBacktracking).toBe(true);
    expect(result.diff.summary.moved).toBe(2);

    const starved = reoptimizeSeating({ snapshot, baselineAssignments: baseline, options: { ...FAST, budget: { ...FAST_BUDGET, maxRepairSteps: 0 } } });
    expect(starved.outcome).toBe(OPTIMIZER_OUTCOME.NO_SOLUTION_FOUND);
    expect(starved.diagnostics.unplacedGuestIds).toEqual([scenario.guestIds[2]]);
    expect(starved.diagnostics.searchCompleted).toBe(false);
  });

  it('unlocks invalid locks (declined guest, warm violation), re-places them and keeps valid locks', () => {
    const scenario = buildScenario({
      tables: [{ capacity: 4, zone: WARM }, { capacity: 4 }, { capacity: 4 }],
      guests: Array.from({ length: 10 }, () => ({})),
    });
    // Guests 0 (table 2) and 1 (table 3) will invalidate their locks; guest 2's lock stays valid.
    const baseline = planFromPlacement(
      scenario,
      { 0: [1, 1], 1: [2, 1], 2: [2, 2], 3: 0, 4: 0, 5: 0, 6: 1, 7: 1, 8: 2, 9: 2 },
      { locked: [0, 1, 2] },
    );
    const guests = scenario.snapshot.guests.map((g, i) =>
      i === 0 ? { ...g, rsvpStatus: DECLINED } : i === 1 ? { ...g, requiresWarmSeating: true } : g,
    );
    const snapshot = bump(scenario.snapshot, { guests });
    const result = reoptimizeSeating({ snapshot, baselineAssignments: baseline, options: FAST });
    expectValidPlan(snapshot, result, baseline);
    const [g0, g1, g2] = scenario.guestIds;
    expect(result.diff.summary.unlockedDueToInvalidity).toEqual([g0, g1]);
    expect(result.warnings.filter((w) => w.code === 'LOCKED_ASSIGNMENT_UNLOCKED').map((w) => w.guestId).sort()).toEqual([g0, g1]);
    expect(result.retention.pruned).toEqual([g0]);
    expect(result.retention.requeued).toEqual([{ guestId: g1, reason: 'LOCK_INVALIDATED' }]);
    const byGuest = new Map(result.assignments.map((a) => [a.guestId, a]));
    expect(byGuest.get(g1)).toMatchObject({ tableId: scenario.tableIds[0], isLocked: false });
    expect(byGuest.get(g2)).toMatchObject({ tableId: scenario.tableIds[2], seatNumber: 2, isLocked: true });
    expect(result.diff.details.removed).toEqual([g0]);
  });

  it('returns INFEASIBLE (F1) for an RSVP surge above capacity and never mutates its inputs', () => {
    const scenario = buildScenario({
      tables: [{ capacity: 3 }, { capacity: 3 }],
      guests: [{}, {}, {}, {}, {}, {}, { rsvp: PENDING }, { rsvp: PENDING }],
    });
    const baseline = planFromPlacement(scenario, { 0: 0, 1: 0, 2: 0, 3: 1, 4: 1, 5: 1 });
    const guests = scenario.snapshot.guests.map((g) => ({ ...g, rsvpStatus: 'CONFIRMED' }));
    const snapshot = deepFreeze(bump(scenario.snapshot, { guests }));
    const frozenBaseline = deepFreeze(baseline.map((a) => ({ ...a })));
    const result = reoptimizeSeating({ snapshot, baselineAssignments: frozenBaseline, options: FAST });
    expect(result.outcome).toBe(OPTIMIZER_OUTCOME.INFEASIBLE);
    expect(result.blockers).toContainEqual(expect.objectContaining({ check: 'F1', required: 8, available: 6, deficit: 2 }));
    expect(result.construction).toBeNull();
  });

  it('runs on deeply frozen inputs (solver state is separate from the immutable input)', () => {
    const { snapshot } = richScenario(201);
    const frozen = deepFreeze(structuredClone(snapshot));
    const first = optimizeSeating({ snapshot: frozen, options: FAST });
    expect(first.outcome).toBe('SUCCEEDED');
    const baseline = deepFreeze(structuredClone(first.assignments));
    const second = reoptimizeSeating({ snapshot: frozen, baselineAssignments: baseline, options: FAST });
    expectValidPlan(frozen, second, baseline);
    expect(frozen).toEqual(snapshot);
  });

  it('detects stale and newer-than-snapshot baselines through dataVersion', () => {
    const { snapshot } = richScenario(202);
    const first = optimizeSeating({ snapshot, options: FAST });
    const current = reoptimizeSeating({ snapshot, baselineAssignments: first.assignments, baselinePlan: { id: 'pln_a', inputDataVersion: 1 }, options: FAST });
    expect(current.baseline.stale).toBe(false);
    expect(current.warnings.map((w) => w.code)).not.toContain('BASELINE_NEWER_THAN_SNAPSHOT');
    const newer = reoptimizeSeating({ snapshot, baselineAssignments: first.assignments, baselinePlan: { id: 'pln_b', inputDataVersion: 3 }, options: FAST });
    expect(newer.warnings.map((w) => w.code)).toContain('BASELINE_NEWER_THAN_SNAPSHOT');
    const stale = reoptimizeSeating({ snapshot: bump(snapshot), baselineAssignments: first.assignments, baselinePlan: { id: 'pln_c', inputDataVersion: 1 }, options: FAST });
    expect(stale.baseline).toMatchObject({ stale: true, currentDataVersion: 2 });
  });

  it('supports a FULL re-solve with a diff, and requires a baseline', () => {
    const { snapshot } = richScenario(203);
    const first = optimizeSeating({ snapshot, options: FAST });
    const full = reoptimizeSeating({ snapshot, baselineAssignments: first.assignments, mode: 'FULL', options: { ...FAST, seed: 99 } });
    expectValidPlan(snapshot, full, first.assignments, 'FULL');
    expect(full.retention).toBeNull();
    expect(full.scoreBreakdown.weights['SP-05']).toBe(0);
    expect(full.diff.summary.churnRate).toBeCloseTo(churnOf(first.assignments, full.assignments).rate, 12);
    expect(() => reoptimizeSeating({ snapshot })).toThrow(InputValidationError);
  });
});
