/**
 * Category D — simulated annealing: acceptance rule, cooling schedule, deterministic streams,
 * iteration/plateau/safety limits, best-state retention and feasibility preservation.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DELTA_SCALE,
  SAFETY_CHECK_INTERVAL,
  acceptMove,
  calibrateTemperature,
  runAnnealing,
  temperatureAt,
} from '../../src/annealing.js';
import { Mulberry32 } from '../../src/prng.js';
import { buildScenario, PENDING } from '../helpers/builders.js';
import { buildHarness, constructComplete, stateFingerprint } from '../helpers/harness.js';
import { richScenario } from '../helpers/scenarios.js';

function stubRng(values) {
  let i = 0;
  return {
    calls: () => i,
    next: () => {
      if (i >= values.length) throw new Error('unexpected draw');
      return values[i++];
    },
  };
}

function annealingParams(h, overrides = {}) {
  return {
    rng: new Mulberry32(overrides.seed ?? 1),
    iterations: 5000,
    plateauIterations: 1e9,
    T0: 2,
    Tmin: 0.02,
    thresholds: h.thresholds,
    now: () => 0,
    deadline: Infinity,
    move: h.move,
    scratchA: h.scratchA,
    scratchB: h.scratchB,
    bestTableOf: new Int32Array(h.model.G),
    ...overrides,
  };
}

function readyHarness(seed = 81, options) {
  const h = buildHarness(richScenario(seed).snapshot, options);
  constructComplete(h);
  return h;
}

describe('Metropolis acceptance rule', () => {
  it('always accepts improving and neutral moves without consuming randomness', () => {
    const rng = stubRng([]);
    expect(acceptMove(0.5, 1, rng)).toBe(true);
    expect(acceptMove(0, 1e-9, rng)).toBe(true);
    expect(acceptMove(0, 0, rng)).toBe(true);
    expect(rng.calls()).toBe(0);
  });

  it('accepts a worsening move with probability exp(delta / T)', () => {
    const threshold = Math.exp(-1);
    expect(acceptMove(-1, 1, stubRng([threshold - 1e-6]))).toBe(true);
    expect(acceptMove(-1, 1, stubRng([threshold + 1e-6]))).toBe(false);
    expect(acceptMove(-1, 0, stubRng([]))).toBe(false);
    const rng = new Mulberry32(2024);
    let accepted = 0;
    const n = 100_000;
    for (let i = 0; i < n; i++) if (acceptMove(-0.7, 0.5, rng)) accepted += 1;
    expect(accepted / n).toBeCloseTo(Math.exp(-0.7 / 0.5), 2);
  });
});

describe('cooling schedule', () => {
  it('cools geometrically from T0 to Tmin', () => {
    const [T0, Tmin, N] = [5, 0.05, 1000];
    expect(temperatureAt(T0, Tmin, 0, N)).toBe(T0);
    expect(temperatureAt(T0, Tmin, N, N)).toBeCloseTo(Tmin, 12);
    const ratio = temperatureAt(T0, Tmin, 1, N) / T0;
    for (const i of [10, 250, 999]) {
      expect(temperatureAt(T0, Tmin, i + 1, N) / temperatureAt(T0, Tmin, i, N)).toBeCloseTo(ratio, 12);
    }
    expect(temperatureAt(T0, Tmin, 3, 0)).toBe(T0);
  });

  it('reaches Tmin exactly when the full iteration budget is used', () => {
    const h = readyHarness();
    const run = runAnnealing(h.state, annealingParams(h, { iterations: 4000, T0: 3, Tmin: 0.03 }));
    expect(run.terminationReason).toBe('ITERATION_BUDGET');
    expect(run.stats.iterations).toBe(4000);
    expect(run.finalTemperature / 0.03).toBeCloseTo(1, 9);
  });
});

describe('temperature calibration', () => {
  it('sets T0 so that the mean worsening move is accepted with the requested probability, without changing the plan', () => {
    const h = readyHarness();
    const before = stateFingerprint(h.state);
    const calibration = calibrateTemperature(h.state, new Mulberry32(3), {
      samples: 300,
      initialAcceptance: 0.1,
      finalTemperatureRatio: 0.01,
      thresholds: h.thresholds,
      move: h.move,
      scratchA: h.scratchA,
      scratchB: h.scratchB,
    });
    expect(stateFingerprint(h.state)).toEqual(before);
    expect(calibration.worseningSamples).toBeGreaterThan(0);
    expect(Math.exp(-calibration.meanWorsening / calibration.T0)).toBeCloseTo(0.1, 12);
    expect(calibration.Tmin).toBeCloseTo(calibration.T0 * 0.01, 15);
  });
});

describe('annealing run', () => {
  it('accounts for every iteration and never needs the registry to veto a pre-screened move', () => {
    const h = readyHarness();
    const { stats } = runAnnealing(h.state, annealingParams(h));
    expect(stats.accepted + stats.rejected + stats.illegal + stats.noCandidate + stats.registryRejected).toBe(stats.iterations);
    expect(stats.registryRejected).toBe(0);
    expect(stats.improvingAccepted + stats.worseningAccepted).toBeLessThanOrEqual(stats.accepted);
    const byKind = stats.byKind.reduce((s, k) => s + k.accepted, 0);
    expect(byKind).toBe(stats.accepted);
  });

  it('keeps the best state seen and never loses feasibility on any accepted move', () => {
    const h = readyHarness(82);
    const seen = [];
    const run = runAnnealing(
      h.state,
      annealingParams(h, {
        onAccept: (state) => {
          seen.push(state.total());
          const problems = state.verify({ requireComplete: true });
          if (problems.length > 0) throw new Error(problems.join('; '));
        },
      }),
    );
    expect(seen.length).toBeGreaterThan(100);
    expect(run.stats.worseningAccepted).toBeGreaterThan(0);
    expect(run.bestScore).toBeGreaterThanOrEqual(run.initialScore);
    expect(run.bestScore).toBeCloseTo(Math.max(run.initialScore, ...seen), 12);
  });

  it('restores exactly the recorded best assignment and its score', () => {
    const h = readyHarness(83);
    const params = annealingParams(h, { seed: 9 });
    const run = runAnnealing(h.state, params);
    h.state.load(params.bestTableOf);
    expect(h.state.total()).toBeCloseTo(run.bestScore, 9);
    expect(h.state.verify({ requireComplete: true })).toEqual([]);
  });

  it('is a pure hill climber at zero temperature', () => {
    const h = readyHarness(84);
    const totals = [h.state.total()];
    const run = runAnnealing(h.state, annealingParams(h, { T0: 0, Tmin: 0, onAccept: (s) => totals.push(s.total()) }));
    expect(run.stats.worseningAccepted).toBe(0);
    for (let i = 1; i < totals.length; i++) expect(totals[i]).toBeGreaterThanOrEqual(totals[i - 1] - 1e-12);
  });

  it('is deterministic for a seed and differs across seeds', () => {
    const runOnce = (seed) => {
      const h = readyHarness(85);
      const params = annealingParams(h, { seed });
      const run = runAnnealing(h.state, params);
      return { run, best: Array.from(params.bestTableOf), final: Array.from(h.state.tableOf) };
    };
    expect(runOnce(11)).toEqual(runOnce(11));
    expect(runOnce(11).final).not.toEqual(runOnce(12).final);
  });

  it('stops on the plateau rule', () => {
    const h = readyHarness(86);
    const run = runAnnealing(h.state, annealingParams(h, { T0: 1e-6, Tmin: 1e-7, iterations: 100_000, plateauIterations: 300 }));
    expect(run.terminationReason).toBe('PLATEAU');
    expect(run.stats.iterations).toBeLessThan(100_000);
  });

  it('honours a zero iteration budget', () => {
    const h = readyHarness(87);
    const before = Array.from(h.state.tableOf);
    const params = annealingParams(h, { iterations: 0 });
    const run = runAnnealing(h.state, params);
    expect(run.stats.iterations).toBe(0);
    expect(run.terminationReason).toBe('ITERATION_BUDGET');
    expect(run.bestScore).toBe(run.initialScore);
    expect(Array.from(params.bestTableOf)).toEqual(before);
  });

  it('checks the safety deadline before the first iteration and then every 1024 iterations', () => {
    const h = readyHarness(88);
    const immediate = runAnnealing(h.state, annealingParams(h, { now: () => 10, deadline: 10 }));
    expect(immediate.terminationReason).toBe('SAFETY_TIMEOUT');
    expect(immediate.stats.iterations).toBe(0);

    let calls = 0;
    const late = runAnnealing(
      h.state,
      annealingParams(h, {
        iterations: 100_000,
        now: () => {
          calls += 1;
          return calls >= 3 ? 1 : 0;
        },
        deadline: 1,
      }),
    );
    expect(late.terminationReason).toBe('SAFETY_TIMEOUT');
    expect(late.stats.iterations).toBe(2 * SAFETY_CHECK_INTERVAL);
  });
});

describe('degenerate objectives', () => {
  it('keeps a constant 100 when no weighted component applies, accepting neutral moves and never "improving"', () => {
    const scenario = buildScenario({ tables: [{}, {}, {}], guests: Array.from({ length: 8 }, () => ({})) });
    const h = buildHarness(scenario.snapshot, { weights: { 'SP-04': 0 } });
    constructComplete(h);
    expect(h.state.total()).toBe(100);
    const calibration = calibrateTemperature(h.state, new Mulberry32(1), {
      samples: 100,
      initialAcceptance: 0.1,
      finalTemperatureRatio: 0.01,
      thresholds: h.thresholds,
      move: h.move,
      scratchA: h.scratchA,
      scratchB: h.scratchB,
    });
    expect(calibration.meanWorsening).toBe(DEFAULT_DELTA_SCALE);
    const run = runAnnealing(h.state, annealingParams(h, { T0: calibration.T0, Tmin: calibration.Tmin, iterations: 3000, plateauIterations: 1000 }));
    expect(run.bestScore).toBe(100);
    expect(run.stats.bestImprovements).toBe(0);
    expect(run.stats.accepted).toBeGreaterThan(0);
    expect(run.stats.worseningAccepted).toBe(0);
    expect(run.terminationReason).toBe('PLATEAU');
  });

  it('handles an empty model (no confirmed guests)', () => {
    const scenario = buildScenario({ tables: [{}, {}], guests: [{ rsvp: PENDING }] });
    const h = buildHarness(scenario.snapshot);
    expect(h.model.G).toBe(0);
    expect(h.state.total()).toBe(100);
    const run = runAnnealing(h.state, annealingParams(h, { iterations: 500, plateauIterations: 200 }));
    expect(run.stats.noCandidate).toBe(run.stats.iterations);
    expect(run.bestScore).toBe(100);
  });
});
