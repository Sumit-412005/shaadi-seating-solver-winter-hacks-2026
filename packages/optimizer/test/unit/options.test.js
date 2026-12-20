import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OPTIMIZER_BUDGET,
  DEFAULT_WEIGHTS,
  InputValidationError,
  SAFETY_TIMEOUT_MS,
  generateSampleWedding,
} from '@shaadi/domain';
import { DEFAULT_ANNEALING, DEFAULT_SEED, resolveOptimizerOptions } from '../../src/index.js';
import { buildScenario } from '../helpers/builders.js';

const { snapshot } = buildScenario({ tables: [{ capacity: 4 }], guests: [{}, {}] });

function errorFields(fn) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(InputValidationError);
    return (error.details ?? []).map((d) => d.field);
  }
  throw new Error('expected InputValidationError');
}

describe('resolveOptimizerOptions', () => {
  it('applies domain defaults per mode', () => {
    const noDefaults = { ...snapshot, event: { ...snapshot.event, optimizerDefaults: undefined } };
    const full = resolveOptimizerOptions({ snapshot: noDefaults, mode: 'FULL' });
    expect(full.seed).toBe(DEFAULT_SEED);
    expect(full.weights).toEqual(DEFAULT_WEIGHTS.FULL);
    expect(full.budget).toEqual({ ...DEFAULT_OPTIMIZER_BUDGET });
    expect(full.restarts).toBe(DEFAULT_OPTIMIZER_BUDGET.restarts);
    expect(full.iterationsPerRestart).toBe(DEFAULT_OPTIMIZER_BUDGET.iterationsPerRestart);
    expect(full.safetyTimeoutMs).toBe(SAFETY_TIMEOUT_MS.FULL);
    expect(full.annealing).toEqual({ ...DEFAULT_ANNEALING.FULL, moveMix: { ...DEFAULT_ANNEALING.FULL.moveMix } });
    expect(full.preserveLocked).toBe(true);
    expect(full.timestamp).toBe(snapshot.event.updatedAt);
    expect(full.planId).toBeNull();

    const inc = resolveOptimizerOptions({ snapshot: noDefaults, mode: 'INCREMENTAL' });
    expect(inc.weights).toEqual(DEFAULT_WEIGHTS.INCREMENTAL);
    expect(inc.restarts).toBe(1);
    expect(inc.iterationsPerRestart).toBe(DEFAULT_OPTIMIZER_BUDGET.incrementalIterations);
    expect(inc.safetyTimeoutMs).toBe(SAFETY_TIMEOUT_MS.INCREMENTAL);
    expect(inc.annealing.initialAcceptance).toBe(DEFAULT_ANNEALING.INCREMENTAL.initialAcceptance);
  });

  it('prefers explicit options over event optimizerDefaults over domain defaults', () => {
    const sample = generateSampleWedding({ seed: 20261218 });
    const fromEvent = resolveOptimizerOptions({ snapshot: sample, mode: 'FULL' });
    expect(fromEvent.seed).toBe(sample.event.optimizerDefaults.seed);

    const event = {
      ...snapshot.event,
      optimizerDefaults: { seed: 5, weights: { FULL: { 'SP-01': 10 } }, budget: { restarts: 2 } },
    };
    const resolved = resolveOptimizerOptions({
      snapshot: { ...snapshot, event },
      mode: 'FULL',
      options: { seed: 9, budget: { iterationsPerRestart: 10 } },
    });
    expect(resolved.seed).toBe(9);
    expect(resolved.weights['SP-01']).toBe(10);
    expect(resolved.weights['SP-02']).toBe(DEFAULT_WEIGHTS.FULL['SP-02']);
    expect(resolved.budget.restarts).toBe(2);
    expect(resolved.budget.iterationsPerRestart).toBe(10);
    expect(resolved.restarts).toBe(2);
  });

  it('rejects invalid options with field-level details', () => {
    expect(errorFields(() => resolveOptimizerOptions({ snapshot, options: { seed: -1 } }))).toEqual(['seed']);
    expect(errorFields(() => resolveOptimizerOptions({ snapshot, options: { seed: 2 ** 32 } }))).toEqual(['seed']);
    expect(errorFields(() => resolveOptimizerOptions({ snapshot, options: { seed: 1.5 } }))).toEqual(['seed']);
    expect(
      errorFields(() =>
        resolveOptimizerOptions({
          snapshot,
          options: { budget: { restarts: 0, iterationsPerRestart: -1, plateauIterations: 0, maxRepairSteps: 0.5 } },
        }),
      ),
    ).toEqual(['budget.restarts', 'budget.iterationsPerRestart', 'budget.plateauIterations', 'budget.maxRepairSteps']);
    expect(
      errorFields(() =>
        resolveOptimizerOptions({
          snapshot,
          options: { preserveLocked: 'yes', safetyTimeoutMs: 0, now: 5, planId: '', timestamp: '' },
        }),
      ),
    ).toEqual(['preserveLocked', 'safetyTimeoutMs', 'now', 'planId', 'timestamp']);
    expect(
      errorFields(() =>
        resolveOptimizerOptions({
          snapshot,
          options: {
            annealing: {
              initialAcceptance: 1,
              finalTemperatureRatio: 0,
              calibrationSamples: 0,
              moveMix: { relocate: 0, swap: 0, familyBlock: 0 },
            },
          },
        }),
      ),
    ).toEqual([
      'annealing.initialAcceptance',
      'annealing.finalTemperatureRatio',
      'annealing.calibrationSamples',
      'annealing.moveMix',
    ]);
  });

  it('rejects an unknown mode, non-object options and invalid weights', () => {
    expect(() => resolveOptimizerOptions({ snapshot, mode: 'FAST' })).toThrow(InputValidationError);
    expect(() => resolveOptimizerOptions({ snapshot, options: [] })).toThrow(InputValidationError);
    expect(() => resolveOptimizerOptions({ snapshot, options: { weights: { 'SP-01': 101 } } })).toThrow(InputValidationError);
  });
});
