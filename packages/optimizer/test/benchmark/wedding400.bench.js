/**
 * 400-guest optimizer benchmark (ARCHITECTURE.md §13 row 8; NFR-01, NFR-02, OD-01).
 *
 *   npm run bench:optimizer
 *
 * Plain Node.js script (not collected by Vitest). Every number printed is measured on the machine
 * running the script — this is a local measurement, not the deployed Lambda (arm64, 1 769 MB), which
 * is repeated in M6. Wall-clock times use performance.now().
 */
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { EXPLANATION_TAG, generateSampleWedding } from '@shaadi/domain';
import { checkFeasibility, scorePlan, validatePlan } from '@shaadi/validator';
import { optimizeSeating, reoptimizeSeating } from '../../src/index.js';
import { rsvpChurnScenario } from '../helpers/scenarios.js';

const OPTIMIZER_SEEDS = [20261218, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const EXTRA_WEDDING_SEEDS = [1, 2, 3];
const NFR_01_SOLVER_MS = 5000;
const NFR_02_SOLVER_MS = 1500;

const fmt = (x, d = 1) => (typeof x === 'number' ? x.toFixed(d) : String(x));
const quantile = (values, q) => {
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil(q * sorted.length)); // nearest-rank
  return sorted[rank - 1];
};
const median = (values) => {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
/** Explanation coverage of a plan (AC-14): assignments with at least one tag, with a summary, and with the generic tag. */
const isSummarized = (a) => typeof a.explanationSummary === 'string' && a.explanationSummary.trim() !== '';
const coverage = (assignments) => ({
  tagged: `${assignments.filter((a) => a.explanations.length > 0).length}/${assignments.length}`,
  summarized: `${assignments.filter(isSummarized).length}/${assignments.length}`,
  untagged: assignments.filter((a) => a.explanations.length === 0).length,
  unsummarized: assignments.filter((a) => !isSummarized(a)).length,
  generic: assignments.filter((a) => a.explanations.some((e) => e.code === EXPLANATION_TAG.GENERAL_PLACEMENT)).length,
});
let maxHeapUsed = 0;
const sampleHeap = () => {
  maxHeapUsed = Math.max(maxHeapUsed, process.memoryUsage().heapUsed);
};
const timeIt = (fn, repetitions) => {
  const times = [];
  for (let i = 0; i < repetitions; i++) {
    const t0 = performance.now();
    fn();
    times.push(performance.now() - t0);
  }
  return median(times);
};

function printTable(rows, columns) {
  const widths = columns.map(([title, key]) => Math.max(title.length, ...rows.map((r) => String(r[key]).length)));
  const line = (cells) => cells.map((c, i) => String(c).padStart(widths[i])).join('  ');
  console.log(line(columns.map(([title]) => title)));
  for (const r of rows) console.log(line(columns.map(([, key]) => r[key])));
}

console.log('# Shaadi Seating Solver — optimizer benchmark (400-guest sample wedding)');
console.log(`Node ${process.version} · ${os.platform()} ${os.release()} · ${os.cpus()[0]?.model ?? 'unknown CPU'} · ${os.cpus().length} logical CPUs · ${fmt(os.totalmem() / 2 ** 30)} GiB RAM`);
console.log('Default budget: FULL 3 restarts x 150000 iterations (plateau 25000); INCREMENTAL 1 x 40000.\n');

const sample = generateSampleWedding({ seed: 20261218 });
const confirmed = sample.guests.filter((g) => g.rsvpStatus === 'CONFIRMED').length;
console.log(
  `Sample: ${sample.guests.length} guests (${confirmed} confirmed), ${sample.tables.length} tables, ` +
    `${sample.families.length} families, ${sample.relationships.length} relationships.\n`,
);

// ---------------------------------------------------------------------------------------------
// FULL mode, 10 optimizer seeds (run 1 is cold: includes JIT warm-up).
// ---------------------------------------------------------------------------------------------
const fullRuns = [];
for (const seed of OPTIMIZER_SEEDS) {
  const t0 = performance.now();
  const r = optimizeSeating({ snapshot: sample, options: { seed } });
  const wall = performance.now() - t0;
  sampleHeap();
  if (r.outcome !== 'SUCCEEDED') throw new Error(`FULL seed ${seed}: ${r.outcome}`);
  const tm = r.stats.timings;
  fullRuns.push({
    seed,
    result: r,
    computeMs: r.solverRun.computeMs,
    wallMs: wall,
    feasibility: fmt(tm.feasibilityMs),
    construction: fmt(tm.constructionMs),
    annealing: fmt(tm.annealingMs),
    seats: fmt(tm.seatAssignmentMs),
    scoring: fmt(tm.scoringMs),
    validation: fmt(tm.validationMs),
    total: fmt(tm.totalMs),
    iterations: r.solverRun.iterations,
    accepted: r.restarts.reduce((s, x) => s + x.accepted, 0),
    restarts: r.restarts.length,
    stop: r.restarts.map((x) => (x.terminationReason === 'PLATEAU' ? 'P' : x.terminationReason === 'ITERATION_BUDGET' ? 'B' : 'T')).join(''),
    initial: fmt(r.initialScore.total, 2),
    final: fmt(r.scoreBreakdown.total, 2),
    chosen: r.selection.source === 'construction' ? 'constr' : `r${r.selection.restartIndex}`,
    violations: r.validation.violations.length,
    ...coverage(r.assignments),
  });
}
console.log('## FULL mode — canonical sample, 10 optimizer seeds (times in ms; stop: B=budget, P=plateau, T=timeout per restart)');
printTable(fullRuns, [
  ['seed', 'seed'],
  ['total', 'total'],
  ['feas', 'feasibility'],
  ['constr', 'construction'],
  ['anneal', 'annealing'],
  ['seats', 'seats'],
  ['score', 'scoring'],
  ['valid', 'validation'],
  ['iters', 'iterations'],
  ['accepted', 'accepted'],
  ['stop', 'stop'],
  ['initial', 'initial'],
  ['final', 'final'],
  ['chosen', 'chosen'],
  ['viol', 'violations'],
  ['tagged', 'tagged'],
  ['summary', 'summarized'],
  ['generic', 'generic'],
]);
const fullCompute = fullRuns.map((r) => r.computeMs);
const fullScores = fullRuns.map((r) => r.result.scoreBreakdown.total);
const fullInitial = fullRuns.map((r) => r.result.initialScore.total);
console.log(
  `\nFULL solver compute: median ${fmt(median(fullCompute))} ms · p95 ${fmt(quantile(fullCompute, 0.95))} ms · ` +
    `min ${fmt(Math.min(...fullCompute))} · max ${fmt(Math.max(...fullCompute))} (NFR-01 target <= ${NFR_01_SOLVER_MS} ms on Lambda)`,
);
console.log(
  `FULL score: initial (construction) median ${fmt(median(fullInitial), 2)} → final median ${fmt(median(fullScores), 2)} ` +
    `(min ${fmt(Math.min(...fullScores), 2)}, max ${fmt(Math.max(...fullScores), 2)}); zero violations in all runs: ${fullRuns.every((r) => r.violations === 0)}`,
);
const comps = (r) => Object.entries(r.result.scoreBreakdown.components).map(([k, v]) => `${k} ${v === null ? 'n/a' : fmt(v, 3)}`).join(', ');
console.log(`Components (seed ${fullRuns[0].seed}): initial ${Object.entries(fullRuns[0].result.initialScore.components).map(([k, v]) => `${k} ${v === null ? 'n/a' : fmt(v, 3)}`).join(', ')}`);
console.log(`                         final   ${comps(fullRuns[0])}`);

// ---------------------------------------------------------------------------------------------
// FULL mode on differently generated 400-guest weddings (default optimizer seed).
// ---------------------------------------------------------------------------------------------
console.log('\n## FULL mode — other generated weddings (generator seeds 1–3, default optimizer seed)');
const otherRows = [];
for (const weddingSeed of EXTRA_WEDDING_SEEDS) {
  const wedding = generateSampleWedding({ seed: weddingSeed });
  const r = optimizeSeating({ snapshot: wedding });
  sampleHeap();
  otherRows.push({
    wedding: weddingSeed,
    confirmed: wedding.guests.filter((g) => g.rsvpStatus === 'CONFIRMED').length,
    tables: wedding.tables.length,
    outcome: r.outcome,
    total: fmt(r.solverRun.computeMs),
    initial: r.initialScore ? fmt(r.initialScore.total, 2) : '-',
    final: r.scoreBreakdown ? fmt(r.scoreBreakdown.total, 2) : '-',
    violations: r.validation ? r.validation.violations.length : '-',
    ...coverage(r.assignments),
  });
}
printTable(otherRows, [
  ['wedding', 'wedding'],
  ['confirmed', 'confirmed'],
  ['tables', 'tables'],
  ['outcome', 'outcome'],
  ['ms', 'total'],
  ['initial', 'initial'],
  ['final', 'final'],
  ['viol', 'violations'],
  ['tagged', 'tagged'],
  ['summary', 'summarized'],
  ['generic', 'generic'],
]);

// ---------------------------------------------------------------------------------------------
// INCREMENTAL mode — AC-06 RSVP churn (5 declines, one 4-member family confirmed, 7 locks).
// ---------------------------------------------------------------------------------------------
console.log('\n## INCREMENTAL mode — AC-06 scenario, baseline = FULL plan of the same seed');
const incRuns = [];
for (const { seed, result: active } of fullRuns) {
  const churn = rsvpChurnScenario(sample, active.assignments);
  const r = reoptimizeSeating({
    snapshot: churn.snapshot,
    baselineAssignments: churn.baseline,
    baselinePlan: { id: 'pln_active', inputDataVersion: sample.event.dataVersion },
    options: { seed },
  });
  sampleHeap();
  if (r.outcome !== 'SUCCEEDED') throw new Error(`INCREMENTAL seed ${seed}: ${r.outcome}`);
  const baseTable = new Map(churn.baseline.map((a) => [a.guestId, a.tableId]));
  const unaffected = r.assignments.filter((a) => baseTable.has(a.guestId));
  const kept = unaffected.filter((a) => baseTable.get(a.guestId) === a.tableId).length;
  const byGuest = new Map(r.assignments.map((a) => [a.guestId, a]));
  const locksKept = churn.baseline
    .filter((a) => a.isLocked)
    .every((l) => byGuest.get(l.guestId)?.tableId === l.tableId && byGuest.get(l.guestId)?.seatNumber === l.seatNumber);
  incRuns.push({
    seed,
    computeMs: r.solverRun.computeMs,
    total: fmt(r.solverRun.computeMs),
    construction: fmt(r.stats.timings.constructionMs),
    annealing: fmt(r.stats.timings.annealingMs),
    iterations: r.solverRun.iterations,
    stop: r.solverRun.terminationReason,
    kept: `${kept}/${unaffected.length}`,
    keptPct: fmt((100 * kept) / unaffected.length, 2),
    churn: fmt(r.diff.summary.churnRate, 4),
    diff: `+${r.diff.summary.added} -${r.diff.summary.removed} ~${r.diff.summary.moved} s${r.diff.summary.reseated}`,
    locks: locksKept ? 'kept' : 'CHANGED',
    initial: fmt(r.initialScore.total, 2),
    final: fmt(r.scoreBreakdown.total, 2),
    violations: r.validation.violations.length,
    ...coverage(r.assignments),
  });
}
printTable(incRuns, [
  ['seed', 'seed'],
  ['total', 'total'],
  ['constr', 'construction'],
  ['anneal', 'annealing'],
  ['iters', 'iterations'],
  ['stop', 'stop'],
  ['unaffected kept', 'kept'],
  ['%', 'keptPct'],
  ['churn', 'churn'],
  ['diff', 'diff'],
  ['locks', 'locks'],
  ['initial', 'initial'],
  ['final', 'final'],
  ['viol', 'violations'],
  ['tagged', 'tagged'],
  ['summary', 'summarized'],
  ['generic', 'generic'],
]);
const incCompute = incRuns.map((r) => r.computeMs);
console.log(
  `\nINCREMENTAL solver compute: median ${fmt(median(incCompute))} ms · p95 ${fmt(quantile(incCompute, 0.95))} ms ` +
    `(NFR-02 target <= ${NFR_02_SOLVER_MS} ms) · min unaffected kept ${fmt(Math.min(...incRuns.map((r) => Number(r.keptPct))), 2)}% (AC-06 >= 90%)`,
);

// ---------------------------------------------------------------------------------------------
// Validator calls on the final 400-guest plan (median of 20 repetitions each).
// ---------------------------------------------------------------------------------------------
const finalPlan = fullRuns[0].result.assignments;
const feasibilityMs = timeIt(() => checkFeasibility({ snapshot: sample }), 20);
const validateMs = timeIt(() => validatePlan({ snapshot: sample, assignments: finalPlan }), 20);
const scoreMs = timeIt(() => scorePlan({ snapshot: sample, assignments: finalPlan }), 20);
console.log(
  `\nValidator on the final plan (median of 20): checkFeasibility ${fmt(feasibilityMs, 2)} ms · ` +
    `validatePlan ${fmt(validateMs, 2)} ms · scorePlan ${fmt(scoreMs, 2)} ms`,
);

sampleHeap();
const maxRssMiB = process.resourceUsage().maxRSS / 1024;
console.log(
  `Memory: peak process RSS ${fmt(maxRssMiB)} MiB (whole process incl. Node runtime and all retained results) · ` +
    `max heapUsed sampled after runs ${fmt(maxHeapUsed / 2 ** 20)} MiB`,
);
const allRuns = [...fullRuns, ...otherRows, ...incRuns];
const generic = allRuns.map((r) => r.generic);
console.log(
  `Explanations: ${allRuns.reduce((sum, r) => sum + r.untagged, 0)} assignments without a tag and ` +
    `${allRuns.reduce((sum, r) => sum + r.unsummarized, 0)} without a summary in ${allRuns.length} runs (AC-14 wants 0 and 0); ` +
    `generic fallback on ${Math.min(...generic)}–${Math.max(...generic)} assignments per run`,
);
