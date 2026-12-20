/**
 * Category E — end-to-end `optimizeSeating` on small weddings, conflicted groups, wheelchair- and
 * warm-heavy data, locks, proven-infeasible input (AC-02), search failures (AC-03), budget
 * exhaustion, invalid input and the 400-guest sample wedding (AC-04).
 */
import { describe, expect, it } from 'vitest';
import { InputValidationError, generateSampleWedding } from '@shaadi/domain';
import { scorePlan, validatePlan } from '@shaadi/validator';
import { MAX_DIAGNOSTIC_GUESTS, OPTIMIZER_OUTCOME, optimizeSeating } from '../../src/index.js';
import { DECLINED, FAST_BUDGET, NEUTRAL, PENDING, WARM, buildScenario, frozenClock } from '../helpers/builders.js';
import { expectExplained } from '../helpers/explanations.js';
import { richScenario } from '../helpers/scenarios.js';

const FAST = { budget: FAST_BUDGET, now: frozenClock };

/** Independent checks of a SUCCEEDED result against the validator and the input. */
function expectValidPlan(snapshot, result, { mode = 'FULL', baselineAssignments } = {}) {
  expect(result.outcome).toBe(OPTIMIZER_OUTCOME.SUCCEEDED);
  const weights = result.scoreBreakdown.weights;
  const validation = validatePlan({ snapshot, assignments: result.assignments, mode, weights, baselineAssignments });
  expect(validation.violations).toEqual([]);
  expect(validation.isValid).toBe(true);
  // HC-05/HC-06: every confirmed guest exactly once, nobody else.
  const confirmed = snapshot.guests.filter((g) => g.rsvpStatus === 'CONFIRMED').map((g) => g.id).sort();
  const seated = result.assignments.map((a) => a.guestId);
  expect([...seated].sort()).toEqual(confirmed);
  expect(new Set(seated).size).toBe(seated.length);
  // Reported score is the authoritative scorer's, and never worse than the constructed plan.
  expect(result.scoreBreakdown).toEqual(scorePlan({ snapshot, assignments: result.assignments, mode, weights, baselineAssignments }));
  expect(result.scoreBreakdown.total).toBeGreaterThanOrEqual(result.initialScore.total);
  expect(result.scoreBreakdown.total).toBeLessThanOrEqual(100);
  expect(result.validation.isValid).toBe(true);
  expectExplained({ snapshot, assignments: result.assignments, baselineAssignments });
  return validation;
}

const tableOfGuest = (result) => new Map(result.assignments.map((a) => [a.guestId, a.tableId]));

describe('optimizeSeating — successful plans', () => {
  it('seats a small wedding and returns the documented result contract', () => {
    const { snapshot } = richScenario(101);
    const result = optimizeSeating({ snapshot, options: { ...FAST, planId: 'pln_test' } });
    expectValidPlan(snapshot, result);
    expect(result.mode).toBe('FULL');
    expect(result.solverRun).toEqual({
      seed: snapshot.event.optimizerDefaults.seed,
      budget: { ...FAST_BUDGET },
      iterations: result.restarts.reduce((s, r) => s + r.iterations, 0),
      terminationReason: expect.stringMatching(/^(ITERATION_BUDGET|PLATEAU)$/),
      computeMs: 0,
      deterministic: true,
    });
    expect(result.restarts.map((r) => r.index)).toEqual([0, 1]);
    for (const r of result.restarts) {
      expect(r.accepted + r.rejected + r.illegal + r.noCandidate + r.registryRejected).toBe(r.iterations);
      expect(r.registryRejected).toBe(0);
      expect(r.T0).toBeGreaterThan(r.Tmin);
    }
    expect(result.selection.candidateScores).toHaveLength(3);
    expect(Math.max(...result.selection.candidateScores)).toBe(result.scoreBreakdown.total);
    expect(result.construction.queued).toBe(result.assignments.length);
    expect(result.diff).toBeNull();
    expect(result.retention).toBeNull();
    expect(result.assignments.every((a) => a.planId === 'pln_test' && a.updatedAt === snapshot.event.updatedAt)).toBe(true);
    expect(result.assignments.map((a) => a.guestId)).toEqual([...result.assignments.map((a) => a.guestId)].sort());
    expect(result.planFields).toMatchObject({
      sourceMode: 'FULL',
      parentPlanId: null,
      inputDataVersion: snapshot.event.dataVersion,
      expectedAssignmentCount: result.assignments.length,
      validationSummary: { isValid: true, violationCount: 0, seatedCount: result.assignments.length },
      diffSummary: null,
    });
  });

  it('keeps feuding families at different tables (conflicted groups)', () => {
    const guests = [
      ...Array.from({ length: 5 }, () => ({ family: 0 })),
      ...Array.from({ length: 5 }, () => ({ family: 1 })),
      ...Array.from({ length: 6 }, () => ({})),
    ];
    const conflicts = [];
    for (let a = 0; a < 5; a++) for (let b = 5; b < 10; b++) conflicts.push([a, b]);
    const scenario = buildScenario({ tables: Array.from({ length: 4 }, () => ({ capacity: 5 })), guests, conflicts, friends: [[10, 11, 3], [12, 13, 2]] });
    const result = optimizeSeating({ snapshot: scenario.snapshot, options: FAST });
    expectValidPlan(scenario.snapshot, result);
    const at = tableOfGuest(result);
    const tablesA = new Set(scenario.guestIds.slice(0, 5).map((id) => at.get(id)));
    const tablesB = new Set(scenario.guestIds.slice(5, 10).map((id) => at.get(id)));
    for (const t of tablesA) expect(tablesB.has(t)).toBe(false);
    expect(result.scoreBreakdown.components['SP-01']).toBe(1);
  });

  it('handles wheelchair-heavy data (every wheelchair seat needed)', () => {
    const guests = [...Array.from({ length: 12 }, () => ({ wc: true })), ...Array.from({ length: 6 }, () => ({}))];
    const scenario = buildScenario({ tables: Array.from({ length: 4 }, () => ({ capacity: 5, wheelchairSlots: 3 })), guests });
    const result = optimizeSeating({ snapshot: scenario.snapshot, options: FAST });
    expectValidPlan(scenario.snapshot, result);
    for (const a of result.assignments.slice(0, 12)) expect(a.slotType).toBe('WHEELCHAIR');
  });

  it('handles warm-heavy data (warm demand equals WARM capacity, more WARM preferences than seats)', () => {
    const guests = [...Array.from({ length: 12 }, () => ({ warm: true })), ...Array.from({ length: 8 }, () => ({ pref: WARM }))];
    const tables = [{ capacity: 6, zone: WARM }, { capacity: 6, zone: WARM }, { capacity: 6 }, { capacity: 6 }];
    const scenario = buildScenario({ tables, guests });
    const result = optimizeSeating({ snapshot: scenario.snapshot, options: FAST });
    expectValidPlan(scenario.snapshot, result);
    expect(result.scoreBreakdown.components['SP-03']).toBe(0);
  });

  it('seats wheelchair + warm guests together with wheelchair-only and warm-only guests', () => {
    const tables = [
      { capacity: 4, wheelchairSlots: 1, zone: WARM },
      { capacity: 4, wheelchairSlots: 1, zone: WARM },
      { capacity: 4, wheelchairSlots: 2, zone: NEUTRAL },
    ];
    const guests = [{ wc: true, warm: true }, { wc: true, warm: true }, { warm: true }, { warm: true }, { wc: true }, { wc: true }, {}, {}, {}, {}];
    const scenario = buildScenario({ tables, guests });
    const result = optimizeSeating({ snapshot: scenario.snapshot, options: FAST });
    expectValidPlan(scenario.snapshot, result);
    const both = result.assignments.slice(0, 2);
    expect(new Set(both.map((a) => a.tableId))).toEqual(new Set(scenario.tableIds.slice(0, 2)));
    expect(both.every((a) => a.seatNumber === 1)).toBe(true);
  });

  it('keeps valid locks exactly (table, seat, isLocked) and explains them', () => {
    const { snapshot } = richScenario(102);
    const first = optimizeSeating({ snapshot, options: FAST });
    const baseline = first.assignments.map((a, i) => (i % 5 === 0 ? { ...a, isLocked: true } : a));
    const locked = baseline.filter((a) => a.isLocked);
    const result = optimizeSeating({ snapshot, baselineAssignments: baseline, baselinePlan: { id: 'pln_base', inputDataVersion: 1 }, options: { ...FAST, seed: 7 } });
    expectValidPlan(snapshot, result, { baselineAssignments: baseline });
    const byGuest = new Map(result.assignments.map((a) => [a.guestId, a]));
    for (const lock of locked) {
      const a = byGuest.get(lock.guestId);
      expect([a.tableId, a.seatNumber, a.isLocked]).toEqual([lock.tableId, lock.seatNumber, true]);
      expect(a.explanations[0].code).toBe('LOCKED_BY_PLANNER');
    }
    expect(result.assignments.filter((a) => a.isLocked)).toHaveLength(locked.length);
    expect(result.diff.summary.added + result.diff.summary.moved + result.diff.summary.reseated + result.diff.summary.unchanged).toBe(result.assignments.length);
    expect(result.planFields.parentPlanId).toBe('pln_base');

    const ignored = optimizeSeating({ snapshot, baselineAssignments: baseline, options: { ...FAST, preserveLocked: false } });
    expectValidPlan(snapshot, ignored, { baselineAssignments: baseline });
    expect(ignored.assignments.some((a) => a.isLocked)).toBe(false);
  });

  it('unlocks and re-places locks that became invalid, with warnings and diff entries', () => {
    const scenario = buildScenario({
      tables: [{ capacity: 4, zone: WARM }, { capacity: 4 }, { capacity: 4 }],
      guests: Array.from({ length: 9 }, () => ({})),
    });
    const first = optimizeSeating({ snapshot: scenario.snapshot, options: FAST });
    const neutralLock = first.assignments.find((a) => a.tableId !== scenario.tableIds[0]);
    const otherLock = first.assignments.find((a) => a.guestId !== neutralLock.guestId);
    const baseline = first.assignments.map((a) => (a === neutralLock || a === otherLock ? { ...a, isLocked: true } : a));
    // The neutral-table lock now violates HC-04 (guest needs warm seating); the other locked guest declined.
    const guests = scenario.snapshot.guests.map((g) =>
      g.id === neutralLock.guestId ? { ...g, requiresWarmSeating: true } : g.id === otherLock.guestId ? { ...g, rsvpStatus: DECLINED } : g,
    );
    const snapshot = { ...scenario.snapshot, guests };
    const result = optimizeSeating({ snapshot, baselineAssignments: baseline, options: FAST });
    expectValidPlan(snapshot, result, { baselineAssignments: baseline });
    expect(result.diff.summary.unlockedDueToInvalidity).toEqual([neutralLock.guestId, otherLock.guestId].sort());
    const unlockWarnings = result.warnings.filter((w) => w.code === 'LOCKED_ASSIGNMENT_UNLOCKED');
    expect(unlockWarnings.map((w) => w.reason).sort()).toEqual(['LOCKED_GUEST_NOT_CONFIRMED', 'LOCKED_WARM_VIOLATION']);
    expect(tableOfGuest(result).get(neutralLock.guestId)).toBe(scenario.tableIds[0]);
    expect(result.diff.details.removed).toEqual([otherLock.guestId]);
  });

  it('returns a valid empty plan with a warning when no guest is confirmed', () => {
    const scenario = buildScenario({ tables: [{}, {}], guests: [{ rsvp: PENDING }, { rsvp: DECLINED }] });
    const result = optimizeSeating({ snapshot: scenario.snapshot, options: FAST });
    expect(result.outcome).toBe('SUCCEEDED');
    expect(result.assignments).toEqual([]);
    expect(result.scoreBreakdown.total).toBe(100);
    expect(result.warnings.map((w) => w.code)).toContain('NO_CONFIRMED_GUESTS');
  });
});

describe('optimizeSeating — proven infeasibility, search failures and invalid input', () => {
  const cases = [
    [
      'F2: 12 wheelchair users, 8 wheelchair seats',
      { tables: Array.from({ length: 4 }, () => ({ capacity: 10, wheelchairSlots: 2 })), guests: Array.from({ length: 12 }, () => ({ wc: true })) },
      'F2',
      4,
    ],
    [
      'F3: 25 warm-required guests, 20 WARM seats',
      {
        tables: [{ capacity: 10, zone: WARM }, { capacity: 10, zone: WARM }, { capacity: 10 }, { capacity: 10 }, { capacity: 10 }],
        guests: Array.from({ length: 25 }, () => ({ warm: true })),
      },
      'F3',
      5,
    ],
    [
      'F4: 3 wheelchair + warm guests, 10 wheelchair seats but 2 at WARM tables',
      {
        tables: [{ capacity: 10, wheelchairSlots: 2, zone: WARM }, ...Array.from({ length: 4 }, () => ({ capacity: 10, wheelchairSlots: 2 }))],
        guests: Array.from({ length: 3 }, () => ({ wc: true, warm: true })),
      },
      'F4',
      1,
    ],
    [
      'F1: 405 confirmed guests, 400 seats',
      { tables: Array.from({ length: 40 }, () => ({ capacity: 10 })), guests: Array.from({ length: 405 }, () => ({})) },
      'F1',
      5,
    ],
  ];

  it.each(cases)('AC-02 %s → INFEASIBLE with the exact deficit, without searching', (_name, spec, check, deficit) => {
    const { snapshot } = buildScenario(spec);
    const result = optimizeSeating({ snapshot, options: FAST });
    expect(result.outcome).toBe(OPTIMIZER_OUTCOME.INFEASIBLE);
    expect(result.blockers).toContainEqual(expect.objectContaining({ check, deficit }));
    expect(result.construction).toBeNull();
    expect(result.restarts).toEqual([]);
    expect(result.assignments).toEqual([]);
  });

  it('AC-03: an odd conflict cycle over two tables passes the pre-checks and ends NO_SOLUTION_FOUND (never INFEASIBLE)', () => {
    const scenario = buildScenario({
      tables: [{ capacity: 5 }, { capacity: 5 }],
      guests: Array.from({ length: 5 }, () => ({})),
      conflicts: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 0]],
    });
    const result = optimizeSeating({ snapshot: scenario.snapshot, options: FAST });
    expect(result.feasibility.outcome).toBe('FEASIBLE');
    expect(result.outcome).toBe(OPTIMIZER_OUTCOME.NO_SOLUTION_FOUND);
    expect(result.assignments).toEqual([]);
    expect(result.diagnostics.totalUnplaced).toBeGreaterThan(0);
    for (const id of result.diagnostics.unplacedGuestIds) expect(scenario.guestIds).toContain(id);
    expect(result.diagnostics.unplacedGuests[0].blockingConstraints).toEqual({ 'HC-02': 2 });
    expect(result.diagnostics.searchCompleted).toBe(true);
    expect(result.diagnostics.unplacedGuests.length).toBeLessThanOrEqual(MAX_DIAGNOSTIC_GUESTS);
  });

  it('reports NO_SOLUTION_FOUND when the repair budget is exhausted, and succeeds with the default budget', () => {
    // A 5-guest instance with exactly one valid plan ({0,1,2} at table 1, {3,4} at table 2) that greedy
    // placement and repair miss; only backtracking finds it.
    const scenario = buildScenario({
      tables: [{ capacity: 4 }, { capacity: 2, wheelchairSlots: 1, zone: WARM }],
      guests: [{}, { pref: WARM }, { pref: WARM }, {}, {}],
      conflicts: [[0, 4], [4, 2], [1, 4], [0, 3]],
    });
    const solved = optimizeSeating({ snapshot: scenario.snapshot, options: FAST });
    expectValidPlan(scenario.snapshot, solved);
    expect(solved.construction.usedBacktracking).toBe(true);
    const at = tableOfGuest(solved);
    expect([0, 1, 2].map((i) => at.get(scenario.guestIds[i]))).toEqual(Array(3).fill(scenario.tableIds[0]));

    const starved = optimizeSeating({ snapshot: scenario.snapshot, options: { ...FAST, budget: { ...FAST_BUDGET, maxRepairSteps: 0 } } });
    expect(starved.outcome).toBe(OPTIMIZER_OUTCOME.NO_SOLUTION_FOUND);
    expect(starved.feasibility.outcome).toBe('FEASIBLE');
    expect(starved.diagnostics.searchCompleted).toBe(false);
    expect(starved.diagnostics.maxRepairSteps).toBe(0);
    expect(starved.diagnostics.suggestion).toMatch(/maxRepairSteps/);
  });

  it('returns INVALID_INPUT for invalid stored data without searching', () => {
    const scenario = buildScenario({ tables: [{ capacity: 2, wheelchairSlots: 3 }], guests: [{}] });
    const result = optimizeSeating({ snapshot: scenario.snapshot, options: FAST });
    expect(result.outcome).toBe(OPTIMIZER_OUTCOME.INVALID_INPUT);
    expect(result.inputErrors[0]).toMatchObject({ ruleId: 'IV-01', field: 'wheelchairSlots' });
    expect(result.construction).toBeNull();
  });

  it('throws InputValidationError for caller errors (options, missing or malformed baseline)', () => {
    const { snapshot } = richScenario(103);
    expect(() => optimizeSeating({ snapshot, options: { seed: -5 } })).toThrow(InputValidationError);
    expect(() => optimizeSeating({ snapshot, mode: 'INCREMENTAL' })).toThrow(InputValidationError);
    expect(() => optimizeSeating({ snapshot, baselineAssignments: 'nope' })).toThrow(InputValidationError);
  });
});

describe('optimizeSeating — 400-guest sample wedding (AC-04)', () => {
  it('produces a valid plan with zero violations using the default budget', () => {
    const sample = generateSampleWedding({ seed: 20261218 });
    const result = optimizeSeating({ snapshot: sample });
    expectValidPlan(sample, result);
    expect(result.assignments).toHaveLength(400);
    expect(result.solverRun.deterministic).toBe(true);
    expect(result.solverRun.terminationReason).not.toBe('SAFETY_TIMEOUT');
    expect(result.scoreBreakdown.total).toBeGreaterThan(result.initialScore.total);
    expect(result.restarts.every((r) => r.registryRejected === 0)).toBe(true);
    expect(result.planFields.inputCounts).toEqual({
      guests: sample.guests.length,
      confirmed: 400,
      tables: sample.tables.length,
      relationships: sample.relationships.length,
    });
    // AC-14 tag coverage: 400 of 400 (expectValidPlan also compares every tag with the oracle).
    expect(result.assignments.filter((a) => a.explanations.length > 0)).toHaveLength(400);
  });
});
