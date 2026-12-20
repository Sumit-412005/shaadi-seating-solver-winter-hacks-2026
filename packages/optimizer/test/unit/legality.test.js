/**
 * Category B — move legality. Every rejection is checked against the validator's constraint
 * registry, the state must be untouched by a rejected move, and accepted moves must keep the
 * materialized plan valid under the full `validatePlan` (HC-01..HC-07).
 */
import { describe, expect, it } from 'vitest';
import { getHardConstraint } from '@shaadi/validator';
import { LEGALITY, fastLegality, registryViolation } from '../../src/legality.js';
import { Mulberry32 } from '../../src/prng.js';
import { DRAFT_PRONE, NEUTRAL, WARM, buildScenario, planFromPlacement } from '../helpers/builders.js';
import {
  buildHarness,
  constructComplete,
  materialize,
  oracleValidate,
  randomWalk,
  stateFingerprint,
} from '../helpers/harness.js';
import { richScenario } from '../helpers/scenarios.js';

// Guests: 0 w (warm), 1 W (wheelchair), 2 a, 3 b, 4 c (conflicts with a), 5 d + 6 e (family 0), 7 L (locked
// non-wheelchair guest in wheelchair seat 1 of T0, which leaves T0 with 0 usable wheelchair seats).
const scenario = buildScenario({
  tables: [
    { capacity: 3, wheelchairSlots: 1, zone: WARM },
    { capacity: 2, wheelchairSlots: 0, zone: NEUTRAL },
    { capacity: 3, wheelchairSlots: 1, zone: NEUTRAL },
    { capacity: 3, wheelchairSlots: 0, zone: DRAFT_PRONE },
  ],
  guests: [{ warm: true }, { wc: true }, {}, {}, {}, { family: 0 }, { family: 0 }, {}],
  conflicts: [[4, 2]],
});
const placement = { 0: 0, 1: 2, 2: 1, 3: 1, 4: 3, 5: 2, 6: 3, 7: [0, 1] };
const [w, W, a, b, c, d, e, L] = [0, 1, 2, 3, 4, 5, 6, 7];
const [T0, T1, T2, T3] = [0, 1, 2, 3];

function seededHarness() {
  const baseline = planFromPlacement(scenario, placement, { locked: [L] });
  const h = buildHarness(scenario.snapshot, { baselineAssignments: baseline });
  for (const [g, p] of Object.entries(placement)) {
    const t = Array.isArray(p) ? p[0] : p;
    if (h.state.tableOf[Number(g)] === t) continue;
    h.move.reset().add(Number(g), t);
    expect(registryViolation(h.state, h.move)).toBeNull();
    h.state.apply(h.move);
  }
  expect(h.state.verify({ requireComplete: true })).toEqual([]);
  expect(h.model.availWc[T0]).toBe(0);
  return h;
}

function check(h, movers) {
  h.move.reset();
  for (const [g, t] of movers) h.move.add(g, t);
  const before = stateFingerprint(h.state);
  const code = fastLegality(h.state, h.move);
  const violation = registryViolation(h.state, h.move);
  expect(stateFingerprint(h.state)).toEqual(before);
  expect(h.state.verify({ requireComplete: true })).toEqual([]);
  return { code, violation };
}

describe('move legality: each hard constraint rejects, the registry agrees, the state is untouched', () => {
  const cases = [
    ['HC-01 capacity (relocate into the full table)', [[d, T1]], LEGALITY.HC_01, 'HC-01'],
    ['HC-02 conflict (relocate next to a conflicting guest)', [[a, T3]], LEGALITY.HC_02, 'HC-02'],
    ['HC-03 no wheelchair slots at the table', [[W, T3]], LEGALITY.HC_03, 'HC-03'],
    ['HC-03 wheelchair seat taken by a locked non-wheelchair guest', [[W, T0]], LEGALITY.HC_03, 'HC-03'],
    ['HC-04 warm-required guest to a non-WARM table', [[w, T2]], LEGALITY.HC_04, 'HC-04'],
    ['family-block exceeding capacity', [[d, T0], [e, T0]], LEGALITY.HC_01, 'HC-01'],
    ['lock protection (relocate a locked guest)', [[L, T2]], LEGALITY.LOCKED, 'LOCK'],
    ['lock protection (swap with a locked guest)', [[d, T0], [L, T2]], LEGALITY.LOCKED, 'LOCK'],
  ];
  it.each(cases)('%s', (_name, movers, expectedCode, expectedConstraint) => {
    const h = seededHarness();
    const { code, violation } = check(h, movers);
    expect(code).toBe(expectedCode);
    expect(violation?.constraintId).toBe(expectedConstraint);
  });

  it('rejects a move that lists the same guest twice (coverage / HC-05 bookkeeping)', () => {
    const h = seededHarness();
    const { code } = check(h, [[d, T0], [d, T3]]);
    expect(code).toBe(LEGALITY.DUPLICATE_MOVER);
  });

  it('judges each arriving guest against the final table composition', () => {
    const h = seededHarness();
    // Swap the conflicting pair's tables: a leaves T1 and c leaves T3, so neither meets the other.
    expect(check(h, [[a, T3], [c, T1]])).toEqual({ code: LEGALITY.LEGAL, violation: null });
    // Swap into the full table T1: the count is unchanged.
    expect(check(h, [[d, T1], [b, T2]])).toEqual({ code: LEGALITY.LEGAL, violation: null });
  });

  it('applies legal moves so that the full validator still accepts the plan', () => {
    const h = seededHarness();
    for (const movers of [[[d, T0]], [[a, T3], [c, T1]], [[e, T2]]]) {
      const { code, violation } = check(h, movers);
      expect(code).toBe(LEGALITY.LEGAL);
      expect(violation).toBeNull();
      h.state.apply(h.move);
      expect(h.state.verify({ requireComplete: true })).toEqual([]);
      const validation = oracleValidate(h, materialize(h, h.state.tableOf));
      expect(validation.violations).toEqual([]);
    }
    expect(h.state.tableOf[L]).toBe(T0);
  });
});

describe('HC-05..HC-07 are covered by bookkeeping, not by checkMove', () => {
  it('the registry offers no incremental check for HC-05, HC-06 and HC-07', () => {
    const h = seededHarness();
    const input = {
      guestId: h.model.guestIds[d],
      toTableId: h.model.tableIds[T0],
      tableGuestIds: h.state.memberIds[T0],
      availableWheelchairSeats: h.model.availWc[T0],
    };
    for (const id of ['HC-05', 'HC-06', 'HC-07']) expect(getHardConstraint(id).checkMove(h.model.ctx, input)).toBeNull();
  });

  it('long random move sequences never create duplicate, missing, non-confirmed or invalid-seat assignments', () => {
    for (const seed of [1, 2, 3]) {
      const h = buildHarness(richScenario(60 + seed).snapshot);
      constructComplete(h);
      const confirmed = new Set(h.model.guestIds);
      for (let round = 0; round < 10; round++) {
        randomWalk(h, new Mulberry32(seed * 100 + round), 400);
        const assignments = materialize(h, h.state.tableOf);
        const validation = oracleValidate(h, assignments);
        expect(validation.violations).toEqual([]);
        expect(assignments.length).toBe(confirmed.size);
        expect(new Set(assignments.map((x) => x.guestId))).toEqual(confirmed);
      }
    }
  });
});
