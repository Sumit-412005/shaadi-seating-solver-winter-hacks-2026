import { TERMINATION_REASON } from '@shaadi/domain';
import { LEGALITY, LEGALITY_NAMES, fastLegality, registryViolation } from './legality.js';
import { MOVE_KIND_NAMES, proposeMove } from './moves.js';

/** The safety timeout is checked every 1 024 iterations (`ARCHITECTURE.md` §8.2). */
export const SAFETY_CHECK_INTERVAL = 1024;

/** Minimum improvement for a new best state (guards against floating-point noise). */
export const IMPROVEMENT_EPSILON = 1e-9;

/** Fallback worsening-delta scale when calibration observes no non-zero deltas. */
export const DEFAULT_DELTA_SCALE = 1e-3;

/**
 * Metropolis acceptance rule: improving or neutral moves are always accepted; a worsening move
 * (`delta < 0`) is accepted with probability `exp(delta / temperature)`. A draw is consumed
 * from `rng` only for worsening moves.
 * @param {number} delta
 * @param {number} temperature
 * @param {{ next(): number }} rng
 * @returns {boolean}
 */
export function acceptMove(delta, temperature, rng) {
  if (delta >= 0) return true;
  if (!(temperature > 0)) return false;
  return rng.next() < Math.exp(delta / temperature);
}

/**
 * Closed form of the geometric cooling schedule `T(i) = T0 · (Tmin / T0)^(i / N)`.
 * @param {number} T0
 * @param {number} Tmin
 * @param {number} iteration
 * @param {number} totalIterations
 * @returns {number}
 */
export function temperatureAt(T0, Tmin, iteration, totalIterations) {
  if (totalIterations <= 0) return T0;
  return T0 * Math.pow(Tmin / T0, iteration / totalIterations);
}

/**
 * Deterministically calibrate the starting temperature from a seeded sample of legal move
 * deltas (`ARCHITECTURE.md` §8.4): `T0` accepts the mean worsening delta with probability
 * `initialAcceptance`; `Tmin = T0 · finalTemperatureRatio`. Does not change the assignment.
 *
 * @param {import('./state.js').SolverState} state
 * @param {import('./prng.js').Mulberry32} rng
 * @param {{
 *   samples: number,
 *   initialAcceptance: number,
 *   finalTemperatureRatio: number,
 *   thresholds: Float64Array,
 *   move: import('./state.js').Move,
 *   scratchA: Int32Array,
 *   scratchB: Int32Array
 * }} params
 * @returns {{ T0: number, Tmin: number, samples: number, legalSamples: number, worseningSamples: number, meanWorsening: number }}
 */
export function calibrateTemperature(state, rng, params) {
  const { samples, initialAcceptance, finalTemperatureRatio, thresholds, move, scratchA, scratchB } = params;
  const current = state.total();
  let worseSum = 0;
  let worseCount = 0;
  let nonZeroSum = 0;
  let nonZeroCount = 0;
  let legal = 0;
  for (let i = 0; i < samples; i++) {
    if (proposeMove(state, rng, move, thresholds, scratchA, scratchB) < 0) continue;
    if (fastLegality(state, move) !== LEGALITY.LEGAL) continue;
    legal += 1;
    const delta = state.evaluate(move) - current;
    if (delta < 0) {
      worseSum -= delta;
      worseCount += 1;
    }
    if (delta !== 0) {
      nonZeroSum += Math.abs(delta);
      nonZeroCount += 1;
    }
  }
  state.propValid = false;
  const meanWorsening =
    worseCount > 0 ? worseSum / worseCount : nonZeroCount > 0 ? nonZeroSum / nonZeroCount : DEFAULT_DELTA_SCALE;
  const T0 = meanWorsening / -Math.log(initialAcceptance);
  return {
    T0,
    Tmin: T0 * finalTemperatureRatio,
    samples,
    legalSamples: legal,
    worseningSamples: worseCount,
    meanWorsening,
  };
}

/**
 * @typedef {Object} AnnealingStats
 * @property {number} iterations
 * @property {number} accepted
 * @property {number} rejected            Legal moves rejected by the acceptance rule.
 * @property {number} illegal             Moves rejected by the hard-constraint/lock pre-screen.
 * @property {number} noCandidate         Iterations where the operator could not propose a move.
 * @property {number} registryRejected    Pre-screen-legal moves vetoed by the registry (expected 0).
 * @property {number} improvingAccepted
 * @property {number} worseningAccepted
 * @property {number} bestImprovements
 * @property {Record<string, number>} illegalByConstraint
 * @property {Array<{ kind: string, proposed: number, noCandidate: number, illegal: number, accepted: number, rejected: number }>} byKind
 */

/**
 * Phase 2 — simulated annealing over the feasible space (`ARCHITECTURE.md` §8.4).
 * Starts from a valid complete state, only ever applies registry-confirmed legal moves, keeps
 * the best state seen in `bestTableOf`, and stops on the deterministic iteration budget, the
 * plateau rule, or (non-deterministically) the safety timeout checked every 1 024 iterations.
 * The state is left at the *current* (not best) assignment; callers restore `bestTableOf`.
 *
 * @param {import('./state.js').SolverState} state
 * @param {{
 *   rng: import('./prng.js').Mulberry32,
 *   iterations: number,
 *   plateauIterations: number,
 *   T0: number,
 *   Tmin: number,
 *   thresholds: Float64Array,
 *   now: () => number,
 *   deadline: number,
 *   move: import('./state.js').Move,
 *   scratchA: Int32Array,
 *   scratchB: Int32Array,
 *   bestTableOf: Int32Array,
 *   onAccept?: (state: import('./state.js').SolverState) => void
 * }} params
 * @returns {{ initialScore: number, bestScore: number, finalScore: number, finalTemperature: number, terminationReason: string, stats: AnnealingStats }}
 */
export function runAnnealing(state, params) {
  const {
    rng,
    iterations,
    plateauIterations,
    T0,
    Tmin,
    thresholds,
    now,
    deadline,
    move,
    scratchA,
    scratchB,
    bestTableOf,
    onAccept,
  } = params;

  const byKind = MOVE_KIND_NAMES.map((kind) => ({
    kind,
    proposed: 0,
    noCandidate: 0,
    illegal: 0,
    accepted: 0,
    rejected: 0,
  }));
  const illegalCodes = new Int32Array(LEGALITY_NAMES.length);
  let accepted = 0;
  let rejected = 0;
  let illegal = 0;
  let noCandidate = 0;
  let registryRejected = 0;
  let improvingAccepted = 0;
  let worseningAccepted = 0;
  let bestImprovements = 0;

  let current = state.total();
  const initialScore = current;
  let best = current;
  bestTableOf.set(state.tableOf);

  const alpha = iterations > 0 && T0 > 0 ? Math.pow(Tmin / T0, 1 / iterations) : 1;
  let temperature = T0;
  let sinceBest = 0;
  let terminationReason = TERMINATION_REASON.ITERATION_BUDGET;
  let it = 0;

  while (it < iterations) {
    if ((it & (SAFETY_CHECK_INTERVAL - 1)) === 0 && now() >= deadline) {
      terminationReason = TERMINATION_REASON.SAFETY_TIMEOUT;
      break;
    }
    it += 1;

    const kindResult = proposeMove(state, rng, move, thresholds, scratchA, scratchB);
    if (kindResult < 0) {
      noCandidate += 1;
      byKind[-1 - kindResult].noCandidate += 1;
    } else {
      const k = byKind[kindResult];
      k.proposed += 1;
      const code = fastLegality(state, move);
      if (code !== LEGALITY.LEGAL) {
        illegal += 1;
        k.illegal += 1;
        illegalCodes[code] += 1;
      } else if (registryViolation(state, move) !== null) {
        registryRejected += 1;
        k.illegal += 1;
      } else {
        const candidate = state.evaluate(move);
        const delta = candidate - current;
        if (acceptMove(delta, temperature, rng)) {
          state.commit(move);
          current = candidate;
          accepted += 1;
          k.accepted += 1;
          if (delta > 0) improvingAccepted += 1;
          else if (delta < 0) worseningAccepted += 1;
          if (onAccept) onAccept(state);
          if (current > best + IMPROVEMENT_EPSILON) {
            best = current;
            bestTableOf.set(state.tableOf);
            bestImprovements += 1;
            sinceBest = -1;
          }
        } else {
          state.propValid = false;
          rejected += 1;
          k.rejected += 1;
        }
      }
    }

    sinceBest += 1;
    if (sinceBest >= plateauIterations) {
      terminationReason = TERMINATION_REASON.PLATEAU;
      break;
    }
    temperature *= alpha;
  }

  const illegalByConstraint = {};
  for (let c = 1; c < illegalCodes.length; c++) {
    if (illegalCodes[c] > 0) illegalByConstraint[LEGALITY_NAMES[c]] = illegalCodes[c];
  }

  return {
    initialScore,
    bestScore: best,
    finalScore: current,
    finalTemperature: temperature,
    terminationReason,
    stats: {
      iterations: it,
      accepted,
      rejected,
      illegal,
      noCandidate,
      registryRejected,
      improvingAccepted,
      worseningAccepted,
      bestImprovements,
      illegalByConstraint,
      byKind,
    },
  };
}
