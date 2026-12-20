/**
 * `explainAssignments`: the explanations of a plan that was edited after optimization (`FR-11`, `FR-13`).
 * Expected tags and texts come from the independent oracle in `helpers/explanations.js`.
 */
import { describe, expect, it } from 'vitest';
import { EXPLANATION_TAG, generateSampleWedding } from '@shaadi/domain';
import { validateAdjustment, validatePlan } from '@shaadi/validator';
import { explainAssignments, optimizeSeating, reoptimizeSeating } from '../../src/index.js';
import { DECLINED, FAST_BUDGET, buildScenario, frozenClock, planFromPlacement } from '../helpers/builders.js';
import { codesOf, expectExplained } from '../helpers/explanations.js';
import { richScenario, rsvpChurnScenario } from '../helpers/scenarios.js';

const { FAMILY_COHESION, FRIEND_GROUP, GENERAL_PLACEMENT, LOCKED_BY_PLANNER, PRESERVED_FROM_PREVIOUS_PLAN } = EXPLANATION_TAG;
const FAST = { budget: FAST_BUDGET, now: frozenClock };
const bare = (assignments) => assignments.map((a) => ({ ...a, explanations: [], explanationSummary: null }));
const by = (assignments, guestId) => assignments.find((a) => a.guestId === guestId);

// Guests 0, 1, 2 are one family; 3 and 4 are friends; 5 has no relation to anyone.
const scenario = buildScenario({
  tables: [{ capacity: 4 }, { capacity: 4 }],
  guests: [{ family: 0 }, { family: 0 }, { family: 0 }, {}, {}, {}],
  friends: [[3, 4]],
});
const { snapshot, guestIds, tableIds } = scenario;
const plan = explainAssignments({ snapshot, assignments: planFromPlacement(scenario, { 0: 0, 1: 0, 2: 0, 3: 1, 4: 1, 5: 1 }) });

describe('explainAssignments', () => {
  it('rebuilds exactly what the optimizer wrote, in FULL and INCREMENTAL mode, with locks and a baseline', () => {
    const { snapshot: wedding } = richScenario(501);
    const full = optimizeSeating({ snapshot: wedding, options: FAST });
    expect(full.outcome).toBe('SUCCEEDED');
    expect(explainAssignments({ snapshot: wedding, assignments: bare(full.assignments) })).toEqual(full.assignments);

    const locked = full.assignments.map((a, i) => (i % 5 === 0 ? { ...a, isLocked: true } : a));
    const guests = wedding.guests.map((g, i) => (i % 8 === 2 && g.rsvpStatus === 'CONFIRMED' ? { ...g, rsvpStatus: DECLINED } : g));
    const updated = { ...wedding, guests };
    const incremental = reoptimizeSeating({ snapshot: updated, baselineAssignments: locked, options: FAST });
    expect(incremental.outcome).toBe('SUCCEEDED');
    expect(incremental.assignments.some((a) => codesOf(a).includes(PRESERVED_FROM_PREVIOUS_PLAN))).toBe(true);
    expect(explainAssignments({ snapshot: updated, assignments: bare(incremental.assignments), baselineAssignments: locked })).toEqual(incremental.assignments);
  });

  it('after a move, neither the moved guest nor the family left behind keeps a claim that is no longer true', () => {
    expect(codesOf(by(plan, guestIds[2]))).toEqual([FAMILY_COHESION]);
    expect(by(plan, guestIds[0]).explanationSummary).toBe('Seated with 2 of 2 other Family 1 members.');

    const move = { type: 'MOVE', guestId: guestIds[2], toTableId: tableIds[1], toSeatNumber: 4 };
    const { isValid, assignments } = validateAdjustment({ snapshot, assignments: plan, adjustment: move });
    expect(isValid).toBe(true);
    // The validator moves seats only: without a rebuild the old text would stay.
    expect(by(assignments, guestIds[2]).explanationSummary).toBe('Seated with 2 of 2 other Family 1 members.');

    const explained = explainAssignments({ snapshot, assignments });
    expectExplained({ snapshot, assignments: explained });
    expect(codesOf(by(explained, guestIds[2]))).toEqual([GENERAL_PLACEMENT]);
    expect(by(explained, guestIds[0]).explanationSummary).toBe('Seated with 1 of 2 other Family 1 members.');
    const seats = (list) => list.map(({ guestId, tableId, seatNumber, slotType, isLocked }) => ({ guestId, tableId, seatNumber, slotType, isLocked }));
    expect(seats(explained)).toEqual(seats(assignments));
  });

  it('after a swap, friends who were separated lose the friend reason and family members who met gain theirs', () => {
    const swap = { type: 'SWAP', guestIdA: guestIds[0], guestIdB: guestIds[3] };
    const { isValid, assignments } = validateAdjustment({ snapshot, assignments: plan, adjustment: swap });
    expect(isValid).toBe(true);
    const explained = explainAssignments({ snapshot, assignments });
    expectExplained({ snapshot, assignments: explained });
    expect(codesOf(by(plan, guestIds[4]))).toEqual([FRIEND_GROUP]);
    expect(codesOf(by(explained, guestIds[4]))).toEqual([GENERAL_PLACEMENT]);
    expect(codesOf(by(explained, guestIds[3]))).toEqual([GENERAL_PLACEMENT]);
  });

  it('adds and removes the planner-lock reason with the lock', () => {
    const toggle = (assignments) => validateAdjustment({ snapshot, assignments, adjustment: { type: 'TOGGLE_LOCK', guestId: guestIds[5] } }).assignments;
    const locked = explainAssignments({ snapshot, assignments: toggle(plan) });
    expect(codesOf(by(locked, guestIds[5]))).toEqual([LOCKED_BY_PLANNER]);
    expect(explainAssignments({ snapshot, assignments: toggle(locked) })).toEqual(plan);
  });

  it('explains nothing about a seat that breaks a rule, and still explains the others', () => {
    // After the plan was made: guest 0 needs warmth (the table is NEUTRAL) and guest 5 declined.
    const guests = snapshot.guests.map((g, i) => (i === 0 ? { ...g, requiresWarmSeating: true } : i === 5 ? { ...g, rsvpStatus: DECLINED } : g));
    const changed = { ...snapshot, guests };
    expect(validatePlan({ snapshot: changed, assignments: plan }).isValid).toBe(false);
    const explained = explainAssignments({ snapshot: changed, assignments: plan });
    for (const g of [0, 5]) expect(by(explained, guestIds[g])).toMatchObject({ explanations: [], explanationSummary: null });
    expect(codesOf(by(explained, guestIds[1]))).toEqual([FAMILY_COHESION]);
    expect(codesOf(by(explained, guestIds[3]))).toEqual([FRIEND_GROUP]);
  });

  it('copes with unseated guests, unknown tables and duplicate entries, and never changes its input', () => {
    const [first, second, ...others] = plan;
    const broken = [...others, { ...second, tableId: 'tbl_missing' }, first, { ...first, seatNumber: 4 }];
    const before = structuredClone(broken);
    const explained = explainAssignments({ snapshot, assignments: broken.filter((a) => a.guestId !== guestIds[4]) });
    expect(broken).toEqual(before);
    expect(explained).toHaveLength(plan.length);
    for (const a of explained.filter((x) => [first.guestId, second.guestId].includes(x.guestId))) {
      expect(a).toMatchObject({ explanations: [], explanationSummary: null });
    }
    // Guest 4 has no seat, so guest 3 sits with no friend.
    expect(codesOf(by(explained, guestIds[3]))).toEqual([GENERAL_PLACEMENT]);
  });

  it('matches the oracle after manual swaps in a re-optimized plan', () => {
    const wedding = richScenario(502, { guests: 60, tables: 14 }).snapshot;
    const active = optimizeSeating({ snapshot: wedding, options: FAST });
    const result = reoptimizeSeating({ snapshot: wedding, baselineAssignments: active.assignments, options: FAST });
    let edited = 0;
    for (let i = 0; i < result.assignments.length && edited < 10; i += 3) {
      const [a, b] = [result.assignments[i], result.assignments[(i * 7 + 11) % result.assignments.length]];
      if (a.guestId === b.guestId || a.tableId === b.tableId) continue;
      const swapped = validateAdjustment({ snapshot: wedding, assignments: result.assignments, adjustment: { type: 'SWAP', guestIdA: a.guestId, guestIdB: b.guestId } });
      if (!swapped.isValid) continue;
      edited += 1;
      const explained = explainAssignments({ snapshot: wedding, assignments: swapped.assignments, baselineAssignments: active.assignments });
      expectExplained({ snapshot: wedding, assignments: explained, baselineAssignments: active.assignments });
    }
    expect(edited).toBeGreaterThan(3);
  });
});

describe('explainAssignments on the 400-guest sample', () => {
  it('reproduces the optimizer output after the AC-06 RSVP changes', () => {
    const sample = generateSampleWedding({ seed: 20261218 });
    const full = optimizeSeating({ snapshot: sample, options: { now: frozenClock } });
    const churn = rsvpChurnScenario(sample, full.assignments);
    const result = reoptimizeSeating({ snapshot: churn.snapshot, baselineAssignments: churn.baseline, options: { now: frozenClock } });
    expect(result.assignments.some((a) => by(churn.baseline, a.guestId)?.isLocked)).toBe(true);
    expect(explainAssignments({ snapshot: churn.snapshot, assignments: bare(result.assignments), baselineAssignments: churn.baseline })).toEqual(result.assignments);
  });
});
