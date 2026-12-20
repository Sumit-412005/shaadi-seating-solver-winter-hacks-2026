/**
 * Determinism (AC-05, NFR-03): identical canonical input + seed + budget ⇒ deep-equal output,
 * independent of input array order and of the process; the safety timeout is reported as
 * non-reproducible. Wall-clock fields are pinned with an injected clock for deep equality.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generateSampleWedding } from '@shaadi/domain';
import { validatePlan } from '@shaadi/validator';
import { deriveRestartSeed, optimizeSeating, reoptimizeSeating } from '../src/index.js';
import { FAST_BUDGET, frozenClock, shuffled } from './helpers/builders.js';
import { richScenario, rsvpChurnScenario } from './helpers/scenarios.js';

const shuffleSnapshot = (snapshot, seed) => ({
  event: snapshot.event,
  families: shuffled(snapshot.families, seed),
  guests: shuffled(snapshot.guests, seed + 1),
  tables: shuffled(snapshot.tables, seed + 2),
  relationships: shuffled(snapshot.relationships, seed + 3),
});

describe('FULL mode determinism on the 400-guest sample wedding (default budget)', () => {
  const sample = generateSampleWedding({ seed: 20261218 });
  const run = (snapshot) => optimizeSeating({ snapshot, options: { now: frozenClock } });
  const reference = run(sample);

  it('produces deep-equal results for identical input and seed', () => {
    expect(reference.outcome).toBe('SUCCEEDED');
    expect(reference.solverRun.deterministic).toBe(true);
    expect(run(sample)).toEqual(reference);
  });

  it('produces the same result when every input array is shuffled', () => {
    expect(run(shuffleSnapshot(sample, 7))).toEqual(reference);
  });

  it('derives every restart seed from the base seed', () => {
    reference.restarts.forEach((r, i) => expect(r.seed).toBe(deriveRestartSeed(reference.solverRun.seed, i)));
    expect(reference.solverRun.seed).toBe(sample.event.optimizerDefaults.seed);
  });

  it('changes with the seed (the seed actually drives the search)', () => {
    const other = optimizeSeating({ snapshot: sample, options: { now: frozenClock, seed: 1 } });
    expect(other.outcome).toBe('SUCCEEDED');
    expect(other.assignments).not.toEqual(reference.assignments);
  });
});

describe('INCREMENTAL determinism', () => {
  it('re-optimizes identically, also with shuffled snapshot and baseline order', () => {
    const { snapshot } = richScenario(301);
    const active = optimizeSeating({ snapshot, options: { budget: FAST_BUDGET, now: frozenClock } });
    const guests = snapshot.guests.map((g, i) => (i % 10 === 2 && g.rsvpStatus === 'CONFIRMED' ? { ...g, rsvpStatus: 'DECLINED' } : g));
    const updated = { ...snapshot, guests, event: { ...snapshot.event, dataVersion: 2 } };
    const run = (snap, baselineAssignments) =>
      reoptimizeSeating({ snapshot: snap, baselineAssignments, options: { budget: FAST_BUDGET, now: frozenClock } });
    const a = run(updated, active.assignments);
    expect(a.outcome).toBe('SUCCEEDED');
    expect(run(updated, active.assignments)).toEqual(a);
    expect(run(shuffleSnapshot(updated, 11), shuffled(active.assignments, 5))).toEqual(a);
  });

  it('is deterministic on the AC-06 scenario', () => {
    const sample = generateSampleWedding({ seed: 20261218 });
    const active = optimizeSeating({ snapshot: sample, options: { now: frozenClock } });
    const churn = rsvpChurnScenario(sample, active.assignments);
    const run = () => reoptimizeSeating({ snapshot: churn.snapshot, baselineAssignments: churn.baseline, options: { now: frozenClock } });
    expect(run()).toEqual(run());
  });
});

describe('cross-process determinism', () => {
  it('a fresh Node.js process produces the same plan', () => {
    const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
    const optimizerUrl = pathToFileURL(fileURLToPath(new URL('../src/index.js', import.meta.url))).href;
    const scenariosUrl = pathToFileURL(fileURLToPath(new URL('./helpers/scenarios.js', import.meta.url))).href;
    const script = `
      const { optimizeSeating } = await import(${JSON.stringify(optimizerUrl)});
      const { richScenario } = await import(${JSON.stringify(scenariosUrl)});
      const { snapshot } = richScenario(302);
      const r = optimizeSeating({ snapshot, options: { seed: 77, now: () => 0 } });
      process.stdout.write(JSON.stringify({ assignments: r.assignments, score: r.scoreBreakdown, solverRun: r.solverRun, restarts: r.restarts }));
    `;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: repoRoot, encoding: 'utf8' });
    expect(child.stderr).toBe('');
    expect(child.status).toBe(0);
    const { snapshot } = richScenario(302);
    const r = optimizeSeating({ snapshot, options: { seed: 77, now: () => 0 } });
    expect(JSON.parse(child.stdout)).toEqual(
      JSON.parse(JSON.stringify({ assignments: r.assignments, score: r.scoreBreakdown, solverRun: r.solverRun, restarts: r.restarts })),
    );
  });
});

describe('safety timeout', () => {
  it('stops early, keeps a valid plan, warns and marks the run non-deterministic', () => {
    const { snapshot } = richScenario(303);
    let t = 0;
    const result = optimizeSeating({
      snapshot,
      options: { safetyTimeoutMs: 5000, now: () => (t += 1000) },
    });
    expect(result.outcome).toBe('SUCCEEDED');
    expect(result.solverRun.terminationReason).toBe('SAFETY_TIMEOUT');
    expect(result.solverRun.deterministic).toBe(false);
    expect(result.restarts.length).toBeLessThan(3);
    expect(result.warnings.map((w) => w.code)).toContain('SAFETY_TIMEOUT');
    expect(validatePlan({ snapshot, assignments: result.assignments }).isValid).toBe(true);
  });
});
