import {
  InputValidationError,
  InternalInvariantError,
  JOB_STATUS,
  OPTIMIZATION_MODE,
  SOFT_PREFERENCE_ID,
  TERMINATION_REASON,
  canonicalizeAssignments,
  canonicalizeSnapshot,
  compareIds,
  createSeatAssignment,
  deriveSlotType,
  isPlanStale,
} from '@shaadi/domain';
import {
  auditLockedAssignments,
  buildValidationContext,
  checkFeasibility,
  scorePlan,
  validatePlan,
} from '@shaadi/validator';
import { calibrateTemperature, runAnnealing } from './annealing.js';
import { constructAssignment } from './constructive.js';
import { buildExplanations } from './explainer.js';
import { registryViolation } from './legality.js';
import { buildSolverModel } from './model.js';
import { moveKindThresholds } from './moves.js';
import { OPTIMIZER_VERSION, resolveOptimizerOptions } from './options.js';
import { computePlanDiff } from './planDiff.js';
import { Mulberry32, deriveRestartSeed } from './prng.js';
import { retainBaseline } from './reoptimizer.js';
import { assignSeats } from './seatAssigner.js';
import { Move, SolverState, UNPLACED, moveCapacity } from './state.js';

/** Terminal outcomes produced by the optimizer (`PROJECT_REQUIREMENTS.md` §4). */
export const OPTIMIZER_OUTCOME = Object.freeze({
  SUCCEEDED: JOB_STATUS.SUCCEEDED,
  INVALID_INPUT: JOB_STATUS.INVALID_INPUT,
  INFEASIBLE: JOB_STATUS.INFEASIBLE,
  NO_SOLUTION_FOUND: JOB_STATUS.NO_SOLUTION_FOUND,
});

/** Maximum number of unplaceable guests detailed in `NO_SOLUTION_FOUND` diagnostics. */
export const MAX_DIAGNOSTIC_GUESTS = 50;

/**
 * Build SeatAssignment entities in canonical (guest ID) order. Only the final plan is explained:
 * candidates that are merely scored carry no explanations and no summary.
 * @returns {Array<import('@shaadi/domain').SeatAssignment|import('./index.js').ExplainedSeatAssignment>}
 */
function materializeAssignments(model, tableOf, seatOf, { planId, eventId, timestamp, explained = null }) {
  const assignments = [];
  for (let g = 0; g < model.G; g++) {
    const t = tableOf[g];
    const table = model.tables[t];
    const assignment = createSeatAssignment({
      planId,
      eventId,
      guestId: model.guestIds[g],
      tableId: table.id,
      seatNumber: seatOf[g],
      slotType: deriveSlotType(seatOf[g], table.wheelchairSlots),
      isLocked: model.locked[g] === 1,
      explanations: explained ? explained.explanations[g] : [],
      explanationSummary: explained ? explained.summaries[g] : null,
      updatedAt: timestamp,
    });
    assignments.push(assignment);
  }
  return assignments;
}

/**
 * @param {ReturnType<typeof scorePlan>} breakdown
 * @returns {{ total: number, components: Record<string, number|null> }}
 */
function scoreSummary(breakdown) {
  return { total: breakdown.total, components: { ...breakdown.components } };
}

/**
 * Run the full optimization pipeline (`ARCHITECTURE.md` §8–§9). Pure: no I/O; the only clock
 * reads are the injected `now()` for timings and the safety timeout.
 *
 * @param {{
 *   snapshot: object,
 *   mode?: 'FULL'|'INCREMENTAL',
 *   baselineAssignments?: Array<object>,
 *   baselinePlan?: { id?: string, inputDataVersion?: number }|null,
 *   options?: object
 * }} params
 * @returns {object} Optimization result (see `index.js` for the documented contract).
 */
export function runOptimization({
  snapshot,
  mode = OPTIMIZATION_MODE.FULL,
  baselineAssignments,
  baselinePlan = null,
  options = {},
}) {
  const opts = resolveOptimizerOptions({ snapshot, mode, options });
  if (baselineAssignments !== undefined && baselineAssignments !== null && !Array.isArray(baselineAssignments)) {
    throw new InputValidationError('baselineAssignments must be an array when provided.');
  }
  const hasBaseline = Array.isArray(baselineAssignments);
  if (mode === OPTIMIZATION_MODE.INCREMENTAL && !hasBaseline) {
    throw new InputValidationError('INCREMENTAL optimization requires baselineAssignments.');
  }
  const baseline = hasBaseline ? baselineAssignments : [];
  const baselineForScoring = hasBaseline ? baseline : undefined;

  const now = opts.now;
  const startedAt = now();
  const deadline = startedAt + opts.safetyTimeoutMs;
  const timings = {
    feasibilityMs: 0,
    setupMs: 0,
    constructionMs: 0,
    annealingMs: 0,
    seatAssignmentMs: 0,
    scoringMs: 0,
    validationMs: 0,
    totalMs: 0,
  };
  let lastMark = startedAt;
  const lap = (key) => {
    const t = now();
    timings[key] += t - lastMark;
    lastMark = t;
  };

  const result = {
    outcome: null,
    mode,
    optimizerVersion: OPTIMIZER_VERSION,
    assignments: [],
    scoreBreakdown: null,
    initialScore: null,
    validation: null,
    solverRun: {
      seed: opts.seed,
      budget: { ...opts.budget },
      iterations: 0,
      terminationReason: null,
      computeMs: 0,
      deterministic: true,
    },
    restarts: [],
    selection: null,
    construction: null,
    retention: null,
    feasibility: null,
    inputErrors: [],
    blockers: [],
    diagnostics: null,
    warnings: [],
    diff: null,
    baseline: null,
    planFields: null,
    stats: { timings },
  };
  const finish = () => {
    timings.totalMs = now() - startedAt;
    result.solverRun.computeMs = timings.totalMs;
    return result;
  };

  // 1. Input validity and sound feasibility pre-checks (locks pre-placed when preserved).
  const feasibility = checkFeasibility({ snapshot, baselineAssignments: opts.preserveLocked ? baseline : [] });
  lap('feasibilityMs');
  result.feasibility = feasibility;
  if (feasibility.outcome === 'INVALID_INPUT') {
    result.outcome = OPTIMIZER_OUTCOME.INVALID_INPUT;
    result.inputErrors = feasibility.inputErrors;
    return finish();
  }
  result.warnings.push(...feasibility.warnings);
  if (feasibility.outcome === 'INFEASIBLE') {
    result.outcome = OPTIMIZER_OUTCOME.INFEASIBLE;
    result.blockers = feasibility.blockers;
    return finish();
  }

  // 2. Canonical input, lock audit and the immutable solver model.
  const canonical = canonicalizeSnapshot(snapshot);
  const event = canonical.event;
  const canonicalBaseline = canonicalizeAssignments(
    baseline.filter((a) => a && typeof a === 'object' && typeof a.guestId === 'string'),
  );
  const lockAudit =
    opts.preserveLocked && canonicalBaseline.length > 0
      ? auditLockedAssignments({ snapshot: canonical, baselineAssignments: canonicalBaseline })
      : { validLocks: [], unlocked: [] };
  const validLockGuests = new Set(lockAudit.validLocks.map((a) => a.guestId));
  const unlockedDueToInvalidity = [
    ...new Set(lockAudit.unlocked.map((u) => u.guestId).filter((id) => typeof id === 'string' && !validLockGuests.has(id))),
  ].sort(compareIds);
  for (const notice of lockAudit.unlocked) {
    result.warnings.push({
      code: 'LOCKED_ASSIGNMENT_UNLOCKED',
      reason: notice.reason,
      guestId: notice.guestId,
      tableId: notice.tableId,
      seatNumber: notice.seatNumber,
      message: `Locked assignment of guest "${notice.guestId}" is no longer valid (${notice.reason}) and was unlocked.`,
    });
  }
  if (baselinePlan && typeof baselinePlan.inputDataVersion === 'number') {
    const stale = isPlanStale(baselinePlan, event);
    result.baseline = {
      planId: baselinePlan.id ?? null,
      inputDataVersion: baselinePlan.inputDataVersion,
      currentDataVersion: event.dataVersion ?? null,
      stale,
    };
    if (typeof event.dataVersion === 'number' && baselinePlan.inputDataVersion > event.dataVersion) {
      result.warnings.push({
        code: 'BASELINE_NEWER_THAN_SNAPSHOT',
        message: `Baseline plan was built from dataVersion ${baselinePlan.inputDataVersion}, newer than the snapshot's ${event.dataVersion}.`,
      });
    }
  }

  const ctx = buildValidationContext({ snapshot: canonical, assignments: [], baselineAssignments: baselineForScoring });
  const model = buildSolverModel({ ctx, weights: opts.weights, validLocks: lockAudit.validLocks });
  const state = new SolverState(model);
  const move = new Move(moveCapacity(model));

  for (const g of model.lockedGuests) {
    move.reset().add(g, model.lockedTable[g]);
    if (registryViolation(state, move)) {
      throw new InternalInvariantError(`Audited lock for guest "${model.guestIds[g]}" could not be pinned.`);
    }
    state.apply(move);
  }

  let queue;
  if (mode === OPTIMIZATION_MODE.INCREMENTAL) {
    const retention = retainBaseline(state, {
      canonicalBaseline,
      validLocks: lockAudit.validLocks,
      invalidLockGuestIds: unlockedDueToInvalidity,
    });
    queue = [];
    for (let g = 0; g < model.G; g++) if (state.tableOf[g] === UNPLACED) queue.push(g);
    const requeuedIds = new Set(retention.requeued.map((r) => r.guestId));
    result.retention = {
      retained: retention.retained.length,
      lockedPinned: model.lockedGuests.length,
      requeued: retention.requeued,
      pruned: retention.pruned,
      newlyPlaced: queue.filter((g) => !requeuedIds.has(model.guestIds[g])).map((g) => model.guestIds[g]),
    };
  } else {
    queue = Array.from(model.movable);
  }
  lap('setupMs');

  // 3. Phase 1 — constructive initialization with bounded repair and backtracking.
  const construction = constructAssignment(state, { queue, maxRepairSteps: opts.budget.maxRepairSteps });
  lap('constructionMs');
  result.construction = { ...construction.stats, queued: queue.length };
  if (!construction.success) {
    const unplacedIds = construction.unplaced.map((u) => model.guestIds[u.guest]).sort(compareIds);
    // Still NO_SOLUTION_FOUND, never INFEASIBLE: only checkFeasibility proofs produce INFEASIBLE
    // (ARCHITECTURE.md §8.3, AC-03). `searchCompleted` says whether the bounded backtracking explored
    // the whole search space (no plan exists for the current locks) or ran out of budget.
    const searchCompleted = !construction.stats.backtrackBudgetExhausted;
    result.outcome = OPTIMIZER_OUTCOME.NO_SOLUTION_FOUND;
    result.diagnostics = {
      unplacedGuestIds: unplacedIds,
      totalUnplaced: unplacedIds.length,
      unplacedGuests: construction.unplaced
        .map((u) => ({ guestId: model.guestIds[u.guest], blockingConstraints: u.blocking }))
        .sort((a, b) => compareIds(a.guestId, b.guestId))
        .slice(0, MAX_DIAGNOSTIC_GUESTS),
      repairStepsUsed: construction.stats.repairSteps,
      backtrackNodesUsed: construction.stats.backtrackNodes,
      maxRepairSteps: opts.budget.maxRepairSteps,
      searchCompleted,
      suggestion: searchCompleted
        ? 'The feasibility pre-checks found no proof of infeasibility, but the search examined every table placement ' +
          '(respecting valid locks) and found no valid plan. Add tables or seats (including WARM or wheelchair seats ' +
          'where blocked), relax conflicts or remove locks, then retry.'
        : 'The feasibility pre-checks found no proof of infeasibility, but the search budget (budget.maxRepairSteps) ran ' +
          'out before every confirmed guest was seated. Increase budget.maxRepairSteps, or add tables or seats ' +
          '(including WARM or wheelchair seats where blocked) or relax conflicts, then retry.',
    };
    return finish();
  }

  // 4. Candidate evaluation with the authoritative scorer (after Phase 3 seat assignment).
  const preserveBaselineSeats = hasBaseline && (opts.weights[SOFT_PREFERENCE_ID.SP_05] ?? 0) > 0;
  const evaluateCandidate = (tableOf) => {
    const t0 = now();
    const seatOf = assignSeats(model, tableOf, { preserveBaselineSeats });
    const t1 = now();
    const assignments = materializeAssignments(model, tableOf, seatOf, {
      planId: opts.planId,
      eventId: event.id,
      timestamp: opts.timestamp,
    });
    const breakdown = scorePlan({
      snapshot: canonical,
      assignments,
      mode,
      weights: opts.weights,
      baselineAssignments: baselineForScoring,
    });
    const t2 = now();
    timings.seatAssignmentMs += t1 - t0;
    timings.scoringMs += t2 - t1;
    return { tableOf, seatOf, breakdown };
  };

  const initialTableOf = state.snapshotTableOf();
  lastMark = now();
  const constructed = evaluateCandidate(initialTableOf);
  lastMark = now();
  result.initialScore = scoreSummary(constructed.breakdown);

  // 5. Phase 2 — multi-start simulated annealing.
  const thresholds = moveKindThresholds(opts.annealing.moveMix);
  const scratchA = new Int32Array(Math.max(1, model.maxCap));
  const scratchB = new Int32Array(Math.max(1, model.maxCap));
  const bestTableOf = new Int32Array(model.G);
  const candidates = [constructed];
  let timedOut = false;
  let plateauRestarts = 0;
  for (let r = 0; r < opts.restarts; r++) {
    state.load(initialTableOf);
    const restartSeed = deriveRestartSeed(opts.seed, r);
    const rng = new Mulberry32(restartSeed);
    const calibration = calibrateTemperature(state, rng, {
      samples: opts.annealing.calibrationSamples,
      initialAcceptance: opts.annealing.initialAcceptance,
      finalTemperatureRatio: opts.annealing.finalTemperatureRatio,
      thresholds,
      move,
      scratchA,
      scratchB,
    });
    const run = runAnnealing(state, {
      rng,
      iterations: opts.iterationsPerRestart,
      plateauIterations: opts.budget.plateauIterations,
      T0: calibration.T0,
      Tmin: calibration.Tmin,
      thresholds,
      now,
      deadline,
      move,
      scratchA,
      scratchB,
      bestTableOf,
    });
    lap('annealingMs');
    result.solverRun.iterations += run.stats.iterations;
    if (run.terminationReason === TERMINATION_REASON.PLATEAU) plateauRestarts += 1;
    const candidate = evaluateCandidate(Int32Array.from(bestTableOf));
    lastMark = now();
    candidates.push(candidate);
    result.restarts.push({
      index: r,
      seed: restartSeed,
      T0: calibration.T0,
      Tmin: calibration.Tmin,
      calibration: {
        samples: calibration.samples,
        legalSamples: calibration.legalSamples,
        worseningSamples: calibration.worseningSamples,
        meanWorsening: calibration.meanWorsening,
      },
      terminationReason: run.terminationReason,
      startScore: run.initialScore,
      bestIncrementalScore: run.bestScore,
      finalTemperature: run.finalTemperature,
      authoritativeScore: candidate.breakdown.total,
      ...run.stats,
    });
    if (run.terminationReason === TERMINATION_REASON.SAFETY_TIMEOUT) {
      timedOut = true;
      break;
    }
  }

  let best = candidates[0];
  for (let i = 1; i < candidates.length; i++) {
    if (candidates[i].breakdown.total > best.breakdown.total) best = candidates[i];
  }
  const selectedIndex = candidates.indexOf(best);

  // 6. Phase 4 — explanations, final assignments, authoritative postcondition and diff.
  const familyNameById = new Map(canonical.families.map((f) => [f.id, f.name]));
  const explained = buildExplanations(model, best.tableOf, best.seatOf, { familyNameById, hasBaseline });
  const assignments = materializeAssignments(model, best.tableOf, best.seatOf, {
    planId: opts.planId,
    eventId: event.id,
    timestamp: opts.timestamp,
    explained,
  });
  lastMark = now();
  const validation = validatePlan({
    snapshot: canonical,
    assignments,
    mode,
    weights: opts.weights,
    baselineAssignments: baselineForScoring,
  });
  lap('validationMs');
  if (!validation.isValid) {
    throw new InternalInvariantError('Optimizer postcondition failed: plan violates hard constraints.', {
      violationCounts: validation.violationCounts,
      violations: validation.violations.slice(0, 20),
    });
  }

  result.outcome = OPTIMIZER_OUTCOME.SUCCEEDED;
  result.assignments = assignments;
  result.scoreBreakdown = validation.scoreBreakdown;
  result.validation = {
    isValid: validation.isValid,
    violations: validation.violations,
    violationCounts: validation.violationCounts,
  };
  result.solverRun.terminationReason = timedOut
    ? TERMINATION_REASON.SAFETY_TIMEOUT
    : result.restarts.length > 0 && plateauRestarts === result.restarts.length
      ? TERMINATION_REASON.PLATEAU
      : TERMINATION_REASON.ITERATION_BUDGET;
  result.solverRun.deterministic = !timedOut;
  result.selection = {
    source: selectedIndex === 0 ? 'construction' : 'annealing',
    restartIndex: selectedIndex === 0 ? null : selectedIndex - 1,
    candidateScores: candidates.map((c) => c.breakdown.total),
  };
  if (timedOut) {
    result.warnings.push({
      code: 'SAFETY_TIMEOUT',
      message: `Safety timeout (${opts.safetyTimeoutMs} ms) reached; the best valid plan so far was returned and the run is not reproducible.`,
    });
  }
  if (hasBaseline) {
    result.diff = computePlanDiff({ baselineAssignments: canonicalBaseline, assignments, unlockedDueToInvalidity });
  }

  const confirmedCount = model.G;
  result.planFields = {
    sourceMode: mode,
    parentPlanId: baselinePlan?.id ?? null,
    inputDataVersion: event.dataVersion ?? null,
    inputCounts: {
      guests: canonical.guests.length,
      confirmed: confirmedCount,
      tables: canonical.tables.length,
      relationships: canonical.relationships.length,
    },
    expectedAssignmentCount: assignments.length,
    optimizerVersion: OPTIMIZER_VERSION,
    solverRun: result.solverRun,
    scoreBreakdown: {
      total: validation.scoreBreakdown.total,
      components: { ...validation.scoreBreakdown.components },
      weights: { ...validation.scoreBreakdown.weights },
    },
    validationSummary: {
      isValid: true,
      violationCount: 0,
      confirmedCount,
      seatedCount: assignments.length,
      validatedAtDataVersion: event.dataVersion ?? null,
    },
    diffSummary: result.diff ? result.diff.summary : null,
  };
  return finish();
}
