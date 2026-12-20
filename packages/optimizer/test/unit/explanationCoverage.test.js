/**
 * Category E — `AC-14` (`OD-10`, `ADR-014`, `ADR-015`): every assigned guest has at least one valid
 * explanation tag and a summary, in FULL mode, in INCREMENTAL mode and on difficult but feasible input,
 * and explaining a plan changes nothing else. Tags and texts are compared with an independent oracle.
 */
import { describe, expect, it } from 'vitest';
import { EXPLANATION_TAG, createSeatAssignment, generateSampleWedding } from '@shaadi/domain';
import { scorePlan, validatePlan } from '@shaadi/validator';
import { optimizeSeating, reoptimizeSeating } from '../../src/index.js';
import { DECLINED, FAST_BUDGET, PENDING, WARM, buildScenario, frozenClock, planFromPlacement } from '../helpers/builders.js';
import { codesOf, expectExplained } from '../helpers/explanations.js';
import { richScenario, rsvpChurnScenario } from '../helpers/scenarios.js';

const { GENERAL_PLACEMENT, WARM_ZONE_REQUIRED } = EXPLANATION_TAG;
const FAST = { budget: FAST_BUDGET, now: frozenClock };
const codesByGuest = (result) => new Map(result.assignments.map((a) => [a.guestId, codesOf(a)]));

describe('explanation coverage — generated 400-guest weddings', () => {
  // In each of these weddings some guests have no specific reason (12 of 400 in wedding 3).
  it.each([1, 2, 3])('explains and summarizes every guest of wedding %i, in FULL mode and after RSVP changes', (seed) => {
    const snapshot = generateSampleWedding({ seed });
    const full = optimizeSeating({ snapshot });
    expect(full.outcome).toBe('SUCCEEDED');
    expect(full.assignments).toHaveLength(400);
    expect(expectExplained({ snapshot, assignments: full.assignments })).toBeGreaterThan(0);

    const churn = rsvpChurnScenario(snapshot, full.assignments);
    const incremental = reoptimizeSeating({ snapshot: churn.snapshot, baselineAssignments: churn.baseline });
    expect(incremental.outcome).toBe('SUCCEEDED');
    expect(incremental.assignments.length).toBeGreaterThan(390);
    expectExplained({ snapshot: churn.snapshot, assignments: incremental.assignments, baselineAssignments: churn.baseline });
  });
});

describe('explanation coverage — INCREMENTAL', () => {
  it('gives guests who had to change tables the fallback, never a "kept at the same table" reason', () => {
    // A newly confirmed warm-seating guest conflicts with both guests at the only WARM table.
    const tables = [{ capacity: 3, zone: WARM }, { capacity: 3 }];
    const before = buildScenario({ tables, guests: [{}, {}, { warm: true, rsvp: PENDING }] });
    const { snapshot, guestIds } = buildScenario({ tables, guests: [{}, {}, { warm: true }], conflicts: [[2, 0], [2, 1]] });
    const baselineAssignments = planFromPlacement(before, { 0: 0, 1: 0 });
    const result = reoptimizeSeating({ snapshot, baselineAssignments, options: FAST });
    expect(result.outcome).toBe('SUCCEEDED');
    expect(result.diff.summary.moved).toBe(2);
    expect(expectExplained({ snapshot, assignments: result.assignments, baselineAssignments })).toBe(2);
    const codes = codesByGuest(result);
    expect([0, 1, 2].map((g) => codes.get(guestIds[g]))).toEqual([[GENERAL_PLACEMENT], [GENERAL_PLACEMENT], [WARM_ZONE_REQUIRED]]);
  });

  it('gives the same result whatever explanations the baseline plan stores (including [] from older plans)', () => {
    const { snapshot } = richScenario(401);
    const active = optimizeSeating({ snapshot, options: FAST });
    const guests = snapshot.guests.map((g, i) => (i % 8 === 2 && g.rsvpStatus === 'CONFIRMED' ? { ...g, rsvpStatus: DECLINED } : g));
    const updated = { ...snapshot, guests, event: { ...snapshot.event, dataVersion: 2 } };
    const run = (baselineAssignments) => reoptimizeSeating({ snapshot: updated, baselineAssignments, options: FAST });
    const result = run(active.assignments);
    expect(result.outcome).toBe('SUCCEEDED');
    expectExplained({ snapshot: updated, assignments: result.assignments, baselineAssignments: active.assignments });
    const stored = [
      { explanations: [], explanationSummary: undefined },
      { explanations: [{ code: GENERAL_PLACEMENT, message: 'Stored earlier.' }], explanationSummary: 'Stored earlier.' },
    ];
    for (const texts of stored) expect(run(active.assignments.map((a) => ({ ...a, ...texts })))).toEqual(result);
  });
});

describe('explanation coverage — difficult but feasible input', () => {
  it('explains a plan that only backtracking finds, without claiming the preferences it had to miss', () => {
    // The conflicts allow exactly one plan: {0, 1, 2} at the NEUTRAL table, {3, 4} at the WARM one.
    // Guests 1 and 2 prefer WARM and cannot have it, so nobody has a specific reason.
    const { snapshot, guestIds, tableIds } = buildScenario({
      tables: [{ capacity: 4 }, { capacity: 2, wheelchairSlots: 1, zone: WARM }],
      guests: [{}, { pref: WARM }, { pref: WARM }, {}, {}],
      conflicts: [[0, 4], [4, 2], [1, 4], [0, 3]],
    });
    const result = optimizeSeating({ snapshot, options: FAST });
    expect(result.outcome).toBe('SUCCEEDED');
    expect(result.construction.usedBacktracking).toBe(true);
    const tableOf = new Map(result.assignments.map((a) => [a.guestId, a.tableId]));
    expect(guestIds.map((id) => tableIds.indexOf(tableOf.get(id)))).toEqual([0, 0, 0, 1, 1]);
    expect(expectExplained({ snapshot, assignments: result.assignments })).toBe(5);
  });

  it('explains every guest when all seats are taken and needs use up the WARM and wheelchair seats', () => {
    const tables = [{ capacity: 4, wheelchairSlots: 2, zone: WARM }, { capacity: 4, wheelchairSlots: 1 }, { capacity: 4 }];
    const guests = [
      { wc: true, warm: true }, { wc: true, warm: true }, { warm: true }, { warm: true }, { wc: true },
      ...Array.from({ length: 7 }, (_, i) => ({ pref: i % 2 === 0 ? WARM : null })),
    ];
    const { snapshot } = buildScenario({ tables, guests, conflicts: [[5, 6], [7, 8], [9, 10], [4, 11]] });
    const result = optimizeSeating({ snapshot, options: FAST });
    expect(result.outcome).toBe('SUCCEEDED');
    expect(result.assignments).toHaveLength(12);
    // Only the five guests with a need have a specific reason; every WARM preference has to be missed.
    expect(expectExplained({ snapshot, assignments: result.assignments })).toBe(7);
  });
});

describe('explanations are output only', () => {
  const { snapshot } = richScenario(402);
  const { outcome, assignments } = optimizeSeating({ snapshot, options: FAST });

  it('an assignment is exactly the domain entity, so rebuilding it loses neither tags nor summary (ADR-016)', () => {
    expect(outcome).toBe('SUCCEEDED');
    expectExplained({ snapshot, assignments });
    for (const assignment of assignments) expect(createSeatAssignment(assignment)).toStrictEqual(assignment);
  });

  it('validation and score are identical for a plan with and without its explanations', () => {
    const bare = assignments.map(({ explanationSummary: _, ...a }) => ({ ...a, explanations: [] }));
    expect(validatePlan({ snapshot, assignments: bare })).toEqual(validatePlan({ snapshot, assignments }));
    expect(scorePlan({ snapshot, assignments: bare })).toEqual(scorePlan({ snapshot, assignments }));
  });
});
