import {
  DEFAULT_OPTIMIZER_BUDGET,
  ENUM_VALUE_SETS,
  InputValidationError,
  OPTIMIZATION_MODE,
  SAFETY_TIMEOUT_MS,
} from '@shaadi/domain';
import { resolveWeights } from '@shaadi/validator';

/** Seed used when neither the options nor the event supply one (matches `createWeddingEvent`). */
export const DEFAULT_SEED = 20261218;

/** Version recorded on every result (`SeatingPlan.optimizerVersion`). */
export const OPTIMIZER_VERSION = '0.1.0';

/**
 * Default annealing parameters per mode (`ARCHITECTURE.md` §8.4). `initialAcceptance` is the
 * probability with which the calibrated starting temperature accepts the mean worsening move;
 * `finalTemperatureRatio` is `Tmin / T0`. Both modes were calibrated on the 400-guest sample
 * wedding in M4 (see DEVELOPMENT_LOG.md). INCREMENTAL starts near-greedy: every move of a retained
 * guest costs SP-05, so a hotter start drifts away from the baseline and never recovers before the
 * plateau rule stops it (measured: no improvement at all with 0.05).
 */
export const DEFAULT_ANNEALING = Object.freeze({
  [OPTIMIZATION_MODE.FULL]: Object.freeze({
    initialAcceptance: 0.1,
    finalTemperatureRatio: 0.01,
    calibrationSamples: 200,
    moveMix: Object.freeze({ relocate: 0.45, swap: 0.4, familyBlock: 0.15 }),
  }),
  [OPTIMIZATION_MODE.INCREMENTAL]: Object.freeze({
    initialAcceptance: 1e-6,
    finalTemperatureRatio: 0.001,
    calibrationSamples: 200,
    moveMix: Object.freeze({ relocate: 0.45, swap: 0.4, familyBlock: 0.15 }),
  }),
});

const BUDGET_FIELDS = Object.freeze([
  ['restarts', 1],
  ['iterationsPerRestart', 0],
  ['incrementalIterations', 0],
  ['plateauIterations', 1],
  ['maxRepairSteps', 0],
]);

/**
 * @param {Array<object>} errors
 * @param {string} field
 * @param {string} message
 */
function pushError(errors, field, message) {
  errors.push({ code: 'INVALID_OPTIMIZER_OPTION', field, message });
}

/**
 * Default wall clock for timings and the safety timeout (never used for decisions).
 * @returns {number}
 */
function defaultNow() {
  return globalThis.performance.now();
}

/**
 * @typedef {Object} ResolvedOptimizerOptions
 * @property {'FULL'|'INCREMENTAL'} mode
 * @property {number} seed
 * @property {Record<string, number>} weights
 * @property {{ restarts: number, iterationsPerRestart: number, incrementalIterations: number, plateauIterations: number, maxRepairSteps: number }} budget
 * @property {number} restarts                 Restarts actually run (FULL: budget.restarts; INCREMENTAL: 1).
 * @property {number} iterationsPerRestart     FULL: budget.iterationsPerRestart; INCREMENTAL: budget.incrementalIterations.
 * @property {boolean} preserveLocked
 * @property {number} safetyTimeoutMs
 * @property {() => number} now
 * @property {string|null} planId
 * @property {string} timestamp
 * @property {{ initialAcceptance: number, finalTemperatureRatio: number, calibrationSamples: number, moveMix: { relocate: number, swap: number, familyBlock: number } }} annealing
 */

/**
 * Resolve and validate optimizer options. Defaults come from the event's `optimizerDefaults`
 * and then from the domain defaults. Invalid options are a caller error and throw
 * `InputValidationError`; they are not an `INVALID_INPUT` outcome (that is reserved for stored data).
 *
 * @param {{ snapshot: object, mode?: string, options?: object }} params
 * @returns {ResolvedOptimizerOptions}
 */
export function resolveOptimizerOptions({ snapshot, mode = OPTIMIZATION_MODE.FULL, options = {} }) {
  if (!ENUM_VALUE_SETS.OPTIMIZATION_MODE.has(mode)) {
    throw new InputValidationError(`Invalid optimization mode "${mode}".`);
  }
  const opts = options ?? {};
  if (typeof opts !== 'object' || Array.isArray(opts)) {
    throw new InputValidationError('Optimizer options must be an object.');
  }

  const eventDefaults = snapshot?.event?.optimizerDefaults ?? {};
  const errors = [];

  const seed = opts.seed ?? eventDefaults.seed ?? DEFAULT_SEED;
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    pushError(errors, 'seed', 'Seed must be an integer between 0 and 4294967295.');
  }

  const weights = resolveWeights(mode, opts.weights ?? eventDefaults.weights?.[mode]);

  const budget = { ...DEFAULT_OPTIMIZER_BUDGET, ...(eventDefaults.budget ?? {}), ...(opts.budget ?? {}) };
  for (const [field, min] of BUDGET_FIELDS) {
    const value = budget[field];
    if (!Number.isSafeInteger(value) || value < min) {
      pushError(errors, `budget.${field}`, `Budget "${field}" must be an integer >= ${min}.`);
    }
  }

  const preserveLocked = opts.preserveLocked ?? true;
  if (typeof preserveLocked !== 'boolean') {
    pushError(errors, 'preserveLocked', 'preserveLocked must be a boolean.');
  }

  const safetyTimeoutMs = opts.safetyTimeoutMs ?? SAFETY_TIMEOUT_MS[mode];
  if (typeof safetyTimeoutMs !== 'number' || !(safetyTimeoutMs > 0)) {
    pushError(errors, 'safetyTimeoutMs', 'safetyTimeoutMs must be a positive number.');
  }

  const now = opts.now ?? defaultNow;
  if (typeof now !== 'function') {
    pushError(errors, 'now', 'now must be a function returning milliseconds.');
  }

  const planId = opts.planId ?? null;
  if (planId !== null && (typeof planId !== 'string' || planId.length === 0)) {
    pushError(errors, 'planId', 'planId must be a non-empty string or null.');
  }

  const timestamp = opts.timestamp ?? snapshot?.event?.updatedAt ?? '1970-01-01T00:00:00.000Z';
  if (typeof timestamp !== 'string' || timestamp.length === 0) {
    pushError(errors, 'timestamp', 'timestamp must be a non-empty ISO string.');
  }

  const annealingDefaults = DEFAULT_ANNEALING[mode];
  const annealingInput = opts.annealing ?? {};
  const annealing = {
    initialAcceptance: annealingInput.initialAcceptance ?? annealingDefaults.initialAcceptance,
    finalTemperatureRatio: annealingInput.finalTemperatureRatio ?? annealingDefaults.finalTemperatureRatio,
    calibrationSamples: annealingInput.calibrationSamples ?? annealingDefaults.calibrationSamples,
    moveMix: { ...annealingDefaults.moveMix, ...(annealingInput.moveMix ?? {}) },
  };
  if (!(annealing.initialAcceptance > 0 && annealing.initialAcceptance < 1)) {
    pushError(errors, 'annealing.initialAcceptance', 'initialAcceptance must be in (0, 1).');
  }
  if (!(annealing.finalTemperatureRatio > 0 && annealing.finalTemperatureRatio <= 1)) {
    pushError(errors, 'annealing.finalTemperatureRatio', 'finalTemperatureRatio must be in (0, 1].');
  }
  if (!Number.isSafeInteger(annealing.calibrationSamples) || annealing.calibrationSamples < 1) {
    pushError(errors, 'annealing.calibrationSamples', 'calibrationSamples must be an integer >= 1.');
  }
  const mix = annealing.moveMix;
  const mixValues = [mix.relocate, mix.swap, mix.familyBlock];
  if (mixValues.some((v) => typeof v !== 'number' || !(v >= 0)) || mixValues.reduce((a, b) => a + b, 0) <= 0) {
    pushError(errors, 'annealing.moveMix', 'moveMix weights must be non-negative numbers with a positive sum.');
  }

  if (errors.length > 0) {
    throw new InputValidationError('Invalid optimizer options.', errors);
  }

  const isFull = mode === OPTIMIZATION_MODE.FULL;
  return {
    mode,
    seed,
    weights,
    budget,
    restarts: isFull ? budget.restarts : 1,
    iterationsPerRestart: isFull ? budget.iterationsPerRestart : budget.incrementalIterations,
    preserveLocked,
    safetyTimeoutMs,
    now,
    planId,
    timestamp,
    annealing,
  };
}
