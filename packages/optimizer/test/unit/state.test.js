import { describe, expect, it } from 'vitest';
import { InternalInvariantError } from '@shaadi/domain';
import { Mulberry32 } from '../../src/prng.js';
import { Move, NO_CHANGE, UNPLACED, moveCapacity } from '../../src/state.js';
import { buildHarness, constructComplete, randomWalk, stateFingerprint } from '../helpers/harness.js';
import { richScenario } from '../helpers/scenarios.js';

describe('SolverState bookkeeping', () => {
  it('holds only confirmed guests (HC-06 by construction) and covers each exactly once after construction (HC-05)', () => {
    const scenario = richScenario(11);
    const h = buildHarness(scenario.snapshot);
    const confirmed = scenario.snapshot.guests.filter((g) => g.rsvpStatus === 'CONFIRMED').map((g) => g.id).sort();
    expect([...h.model.guestIds].sort()).toEqual(confirmed);
    constructComplete(h);
    expect(h.state.placed).toBe(h.model.G);
    expect(h.state.verify({ requireComplete: true })).toEqual([]);
    const seen = new Set();
    for (const list of h.state.members) for (const g of list) seen.add(g);
    expect(seen.size).toBe(h.model.G);
  });

  it('keeps every invariant through thousands of random legal moves', () => {
    const h = buildHarness(richScenario(12).snapshot);
    constructComplete(h);
    const applied = randomWalk(h, new Mulberry32(99), 4000);
    expect(applied).toBeGreaterThan(200);
    expect(h.state.verify({ requireComplete: true })).toEqual([]);
  });

  it('accumulates no drift: incremental accumulators equal a from-scratch recomputation', () => {
    const h = buildHarness(richScenario(13).snapshot);
    constructComplete(h);
    randomWalk(h, new Mulberry32(5), 5000);
    const before = stateFingerprint(h.state);
    const total = h.state.total();
    h.state.recomputeAccumulators();
    const after = stateFingerprint(h.state);
    for (const key of ['famWeighted', 'friendMatched', 'zoneMatched', 'utilSum']) {
      expect(after[key]).toBeCloseTo(before[key], 9);
    }
    expect(after.usedTables).toBe(before.usedTables);
    expect(after.stable).toBe(before.stable);
    expect(h.state.total()).toBeCloseTo(total, 9);
  });

  it('evaluate() is pure with respect to the assignment', () => {
    const h = buildHarness(richScenario(14).snapshot);
    constructComplete(h);
    const rng = new Mulberry32(3);
    for (let i = 0; i < 300; i++) {
      const g = h.model.movable[rng.nextInt(h.model.movable.length)];
      const to = rng.nextInt(h.model.T);
      const before = stateFingerprint(h.state);
      h.move.reset().add(g, to);
      h.state.evaluate(h.move);
      expect(stateFingerprint(h.state)).toEqual(before);
      h.state.propValid = false;
    }
  });

  it('refuses to commit a move that was not evaluated', () => {
    const h = buildHarness(richScenario(15).snapshot);
    constructComplete(h);
    const move = new Move(moveCapacity(h.model)).add(h.model.movable[0], 0);
    expect(() => h.state.commit(move)).toThrow(InternalInvariantError);
  });

  it('load() rebuilds an identical assignment and scores; clear() empties it', () => {
    const h = buildHarness(richScenario(16).snapshot);
    constructComplete(h);
    randomWalk(h, new Mulberry32(8), 1000);
    const tableOf = h.state.snapshotTableOf();
    const total = h.state.total();
    h.state.clear();
    expect(h.state.placed).toBe(0);
    expect(Array.from(h.state.tableOf).every((t) => t === UNPLACED)).toBe(true);
    h.state.load(tableOf);
    expect(Array.from(h.state.tableOf)).toEqual(Array.from(tableOf));
    expect(h.state.total()).toBeCloseTo(total, 9);
    expect(h.state.verify({ requireComplete: true })).toEqual([]);
    expect(Array.from(h.state.newTable).every((x) => x === NO_CHANGE)).toBe(true);
  });
});
