/**
 * Category C — incremental scoring. For every move kind: predicted total (`evaluate`) → commit →
 * independent recomputation with the validator's `scorePlan` on the materialized plan → compare.
 */
import { describe, expect, it } from 'vitest';
import { generateSampleWedding } from '@shaadi/domain';
import { LEGALITY, fastLegality, registryViolation } from '../../src/legality.js';
import { MOVE_KIND, proposeFamilyBlock, proposeRelocate, proposeSwap } from '../../src/moves.js';
import { Mulberry32 } from '../../src/prng.js';
import { optimizeSeating } from '../../src/index.js';
import {
  buildHarness,
  constructComplete,
  materialize,
  materializeTableLevel,
  oracleScore,
  randomWalk,
} from '../helpers/harness.js';
import { richScenario } from '../helpers/scenarios.js';
import { FAST_BUDGET, frozenClock } from '../helpers/builders.js';

const SP = ['SP-01', 'SP-02', 'SP-03', 'SP-04', 'SP-05'];
const PROPOSERS = {
  [MOVE_KIND.RELOCATE]: (h, rng) => proposeRelocate(h.state, rng, h.move),
  [MOVE_KIND.SWAP]: (h, rng) => proposeSwap(h.state, rng, h.move),
  [MOVE_KIND.FAMILY_BLOCK]: (h, rng) => proposeFamilyBlock(h.state, rng, h.move, h.scratchA, h.scratchB),
};

/**
 * Propose legal moves of one kind, apply each and hand (predicted, state) to `check`.
 * Also applies occasional illegal-move checks implicitly (they are skipped).
 */
function exerciseKind(h, kind, seed, count, check) {
  const rng = new Mulberry32(seed);
  let applied = 0;
  for (let attempts = 0; applied < count && attempts < count * 200; attempts++) {
    if (!PROPOSERS[kind](h, rng)) continue;
    if (fastLegality(h.state, h.move) !== LEGALITY.LEGAL || registryViolation(h.state, h.move)) continue;
    const before = h.state.total();
    const predicted = h.state.evaluate(h.move);
    h.state.commit(h.move);
    applied += 1;
    check({ predicted, before, kind });
  }
  return applied;
}

describe('incremental scoring equals full recomputation (FULL mode, SP-05 off)', () => {
  for (const [name, kind] of Object.entries(MOVE_KIND)) {
    it(`${name}: delta → apply → scorePlan agree on total and every component`, () => {
      const h = buildHarness(richScenario(21 + kind).snapshot);
      constructComplete(h);
      randomWalk(h, new Mulberry32(kind + 1), 500);
      const applied = exerciseKind(h, kind, 1000 + kind, 60, ({ predicted }) => {
        const oracle = oracleScore(h, materialize(h, h.state.tableOf));
        expect(predicted).toBeCloseTo(oracle.total, 9);
        expect(h.state.total()).toBeCloseTo(oracle.total, 9);
        const components = h.state.components();
        for (const id of SP) {
          if (oracle.components[id] === null) expect(components[id]).toBeNull();
          else expect(components[id]).toBeCloseTo(oracle.components[id], 9);
        }
      });
      expect(applied).toBe(60);
    });
  }
});

describe('incremental scoring with SP-05 (INCREMENTAL weights and a baseline)', () => {
  /** Build an INCREMENTAL harness whose baseline is a real optimizer plan of the same data. */
  function incrementalHarness(seed, withWheelchair) {
    const { snapshot } = richScenario(seed, { withWheelchair });
    const base = optimizeSeating({ snapshot, options: { budget: FAST_BUDGET, now: frozenClock } });
    expect(base.outcome).toBe('SUCCEEDED');
    const h = buildHarness(snapshot, { mode: 'INCREMENTAL', baselineAssignments: base.assignments });
    h.state.load(h.model.baseTable);
    expect(h.state.verify({ requireComplete: true })).toEqual([]);
    return h;
  }

  for (const [name, kind] of Object.entries(MOVE_KIND)) {
    it(`${name}: total and components equal scorePlan when baseline seats are kept (SP-05 proxy semantics)`, () => {
      const h = incrementalHarness(31 + kind, true);
      expect(h.model.R).toBeGreaterThan(0);
      const applied = exerciseKind(h, kind, 2000 + kind, 50, ({ predicted }) => {
        const oracle = oracleScore(h, materializeTableLevel(h, h.state.tableOf));
        expect(predicted).toBeCloseTo(oracle.total, 9);
        const components = h.state.components();
        for (const id of SP) expect(components[id]).toBeCloseTo(oracle.components[id], 9);
      });
      expect(applied).toBe(50);
    });
  }

  it('with the real Phase 3 seats, validator SP-05 lies in [0.85 × proxy, proxy] and equals it without wheelchair users', () => {
    for (const withWheelchair of [true, false]) {
      const h = incrementalHarness(41, withWheelchair);
      randomWalk(h, new Mulberry32(7), 300);
      for (let step = 0; step < 20; step++) {
        randomWalk(h, new Mulberry32(100 + step), 15);
        const proxy = h.state.components()['SP-05'];
        const real = oracleScore(h, materialize(h, h.state.tableOf, { preserveBaselineSeats: true })).components['SP-05'];
        expect(real).toBeLessThanOrEqual(proxy + 1e-12);
        expect(real).toBeGreaterThanOrEqual(0.85 * proxy - 1e-12);
        if (!withWheelchair) expect(real).toBeCloseTo(proxy, 12);
      }
    }
  });
});

describe('incremental scoring on the 400-guest sample wedding', () => {
  it('stays consistent with scorePlan over a mixed random move sequence', () => {
    const h = buildHarness(generateSampleWedding({ seed: 20261218 }));
    constructComplete(h);
    const rng = new Mulberry32(424242);
    let checked = 0;
    for (const kind of [MOVE_KIND.RELOCATE, MOVE_KIND.SWAP, MOVE_KIND.FAMILY_BLOCK]) {
      checked += exerciseKind(h, kind, rng.nextInt(1 << 30), 15, ({ predicted }) => {
        const oracle = oracleScore(h, materialize(h, h.state.tableOf));
        expect(predicted).toBeCloseTo(oracle.total, 9);
      });
    }
    expect(checked).toBe(45);
  });
});
