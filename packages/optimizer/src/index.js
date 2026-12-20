/**
 * `@shaadi/optimizer` public API (`ARCHITECTURE.md` §3, §8, §9).
 *
 * Pure JavaScript: depends only on `@shaadi/domain` and `@shaadi/validator`; no I/O, no AWS,
 * no persistence. Deterministic for identical canonical input, seed, budget and options unless
 * the wall-clock safety timeout fires (then `solverRun.deterministic === false`).
 *
 * Result contract (all outcomes):
 * - `outcome`: `SUCCEEDED` | `INVALID_INPUT` | `INFEASIBLE` | `NO_SOLUTION_FOUND`
 * - `mode`, `optimizerVersion`, `feasibility` (the validator's `checkFeasibility` report),
 *   `warnings`, `solverRun` `{ seed, budget, iterations, terminationReason, computeMs, deterministic }`,
 *   `stats.timings` (wall-clock; excluded from determinism guarantees together with `computeMs`)
 * - `INVALID_INPUT`: `inputErrors`; `INFEASIBLE`: `blockers` (proof from `F1`–`F8`);
 *   `NO_SOLUTION_FOUND`: `diagnostics` (unplaceable guest IDs + blocking constraints), `construction`
 * - `SUCCEEDED`: `assignments` (ExplainedSeatAssignment[], canonical guest-ID order),
 *   `scoreBreakdown` (authoritative `scorePlan`), `initialScore`, `validation` (postcondition
 *   `validatePlan`, always valid), `restarts` (per-restart statistics), `selection`,
 *   `construction`, `retention` (INCREMENTAL), `diff` (when a baseline is given), `baseline`
 *   (stale-plan check when `baselinePlan` is given) and `planFields` (SeatingPlan fields for M5).
 */
import { InputValidationError, OPTIMIZATION_MODE } from '@shaadi/domain';
import { runOptimization } from './solve.js';

export { OPTIMIZER_OUTCOME, MAX_DIAGNOSTIC_GUESTS } from './solve.js';
export { DEFAULT_ANNEALING, DEFAULT_SEED, OPTIMIZER_VERSION, resolveOptimizerOptions } from './options.js';
export { Mulberry32, RESTART_SEED_STEP, createPrng, deriveRestartSeed } from './prng.js';
export { computePlanDiff } from './planDiff.js';
export { explainAssignments } from './explainPlan.js';

/**
 * Assignment of a `SUCCEEDED` result (`AC-14`): a `SeatAssignment` with at least one entry in
 * `explanations` and a non-empty `explanationSummary`, the same reasons as one sentence.
 * @typedef {import('@shaadi/domain').SeatAssignment & { explanationSummary: string }} ExplainedSeatAssignment
 */

/**
 * Optimize a seating plan (`FR-08`). `FULL` mode solves from scratch, honouring valid locked
 * baseline assignments when `options.preserveLocked` (default `true`); a baseline, if given, is
 * also used for SP-05 (when weighted) and for the `PlanDiff`.
 *
 * @param {{
 *   snapshot: { event: object, families: Array<object>, guests: Array<object>, tables: Array<object>, relationships: Array<object> },
 *   mode?: 'FULL'|'INCREMENTAL',
 *   baselineAssignments?: Array<object>,
 *   baselinePlan?: { id?: string, inputDataVersion?: number }|null,
 *   options?: {
 *     seed?: number,
 *     weights?: Record<string, number>,
 *     budget?: { restarts?: number, iterationsPerRestart?: number, incrementalIterations?: number, plateauIterations?: number, maxRepairSteps?: number },
 *     preserveLocked?: boolean,
 *     safetyTimeoutMs?: number,
 *     now?: () => number,
 *     planId?: string|null,
 *     timestamp?: string,
 *     annealing?: { initialAcceptance?: number, finalTemperatureRatio?: number, calibrationSamples?: number, moveMix?: { relocate?: number, swap?: number, familyBlock?: number } }
 *   }
 * }} params
 * @returns {object}
 */
export function optimizeSeating({ snapshot, mode = OPTIMIZATION_MODE.FULL, baselineAssignments, baselinePlan = null, options = {} } = {}) {
  return runOptimization({ snapshot, mode, baselineAssignments, baselinePlan, options });
}

/**
 * Re-optimize after RSVP or data changes (`FR-10`, `ARCHITECTURE.md` §9). Defaults to
 * `INCREMENTAL` mode: prunes non-confirmed/deleted guests, audits the baseline against the current
 * snapshot, unlocks invalid locks (`PlanDiff.unlockedDueToInvalidity`), pins valid locks, keeps
 * still-valid assignments, places queued and newly confirmed guests (direct placement → repair),
 * then runs a short annealing pass with INCREMENTAL weights (`SP-05`). `FULL` mode re-solves from
 * scratch and still reports the diff.
 *
 * @param {{
 *   snapshot: object,
 *   baselineAssignments: Array<object>,
 *   baselinePlan?: { id?: string, inputDataVersion?: number }|null,
 *   mode?: 'FULL'|'INCREMENTAL',
 *   options?: object
 * }} params
 * @returns {object}
 */
export function reoptimizeSeating({
  snapshot,
  baselineAssignments,
  baselinePlan = null,
  mode = OPTIMIZATION_MODE.INCREMENTAL,
  options = {},
} = {}) {
  if (!Array.isArray(baselineAssignments)) {
    throw new InputValidationError('reoptimizeSeating requires baselineAssignments (the baseline plan assignments).');
  }
  return runOptimization({ snapshot, mode, baselineAssignments, baselinePlan, options });
}
