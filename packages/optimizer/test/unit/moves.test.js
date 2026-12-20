import { describe, expect, it } from 'vitest';
import {
  MOVE_KIND,
  moveKindThresholds,
  proposeFamilyBlock,
  proposeMove,
  proposeRelocate,
  proposeSwap,
} from '../../src/moves.js';
import { Mulberry32 } from '../../src/prng.js';
import { buildScenario, planFromPlacement } from '../helpers/builders.js';
import { buildHarness, constructComplete, randomWalk } from '../helpers/harness.js';
import { richScenario } from '../helpers/scenarios.js';

/** Rich scenario with a few locked guests taken from a constructed plan. */
function lockedHarness(seed) {
  const scenario = richScenario(seed);
  const probe = buildHarness(scenario.snapshot);
  constructComplete(probe);
  const placement = {};
  scenario.snapshot.guests.forEach((guest, i) => {
    const g = probe.model.guestIndexById.get(guest.id);
    if (g !== undefined) placement[i] = probe.state.tableOf[g];
  });
  const lockedSpec = Object.keys(placement)
    .map(Number)
    .filter((_, k) => k % 7 === 0);
  const baseline = planFromPlacement(scenario, placement, { locked: lockedSpec });
  const h = buildHarness(scenario.snapshot, { baselineAssignments: baseline });
  constructComplete(h);
  expect(h.model.lockedGuests.length).toBe(lockedSpec.length);
  return h;
}

function movers(move) {
  return Array.from({ length: move.n }, (_, i) => [move.guests[i], move.to[i]]);
}

describe('relocate operator', () => {
  it('moves exactly one unlocked guest to a different existing table', () => {
    const h = lockedHarness(71);
    const rng = new Mulberry32(1);
    let proposed = 0;
    for (let i = 0; i < 3000; i++) {
      if (!proposeRelocate(h.state, rng, h.move)) continue;
      proposed += 1;
      expect(h.move.kind).toBe(MOVE_KIND.RELOCATE);
      const [[g, to]] = movers(h.move);
      expect(h.move.n).toBe(1);
      expect(h.model.locked[g]).toBe(0);
      expect(to).not.toBe(h.state.tableOf[g]);
      expect(to >= 0 && to < h.model.T).toBe(true);
    }
    expect(proposed).toBeGreaterThan(2900);
  });
});

describe('swap operator', () => {
  it('exchanges two unlocked guests seated at different tables', () => {
    const h = lockedHarness(72);
    const rng = new Mulberry32(2);
    let proposed = 0;
    for (let i = 0; i < 3000; i++) {
      if (!proposeSwap(h.state, rng, h.move)) continue;
      proposed += 1;
      const [[g, tg], [x, tx]] = movers(h.move);
      expect(h.move.n).toBe(2);
      expect(h.model.locked[g] + h.model.locked[x]).toBe(0);
      expect(tg).toBe(h.state.tableOf[x]);
      expect(tx).toBe(h.state.tableOf[g]);
      expect(tg).not.toBe(tx);
    }
    expect(proposed).toBeGreaterThan(1000);
  });
});

describe('family-block operator', () => {
  it('moves the unlocked members of one family at one table together, swapping back non-family guests only when needed', () => {
    const h = lockedHarness(73);
    randomWalk(h, new Mulberry32(9), 500);
    const rng = new Mulberry32(3);
    let proposed = 0;
    let withSwapBack = 0;
    for (let i = 0; i < 4000; i++) {
      if (!proposeFamilyBlock(h.state, rng, h.move, h.scratchA, h.scratchB)) continue;
      proposed += 1;
      const list = movers(h.move);
      const f = h.model.family[list[0][0]];
      const a = h.state.tableOf[list[0][0]];
      const b = list[0][1];
      expect(f).toBeGreaterThanOrEqual(0);
      expect(b).not.toBe(a);
      const block = list.filter(([g]) => h.model.family[g] === f && h.state.tableOf[g] === a);
      const back = list.slice(block.length);
      // The block is exactly the family's unlocked members at table a, all heading to b.
      const expectedBlock = Array.from(h.model.familyMembers[f]).filter((g) => h.state.tableOf[g] === a && !h.model.locked[g]);
      expect(block.map(([g]) => g).sort((x, y) => x - y)).toEqual(expectedBlock);
      for (const [g, t] of block) {
        expect(t).toBe(b);
        expect(h.model.locked[g]).toBe(0);
      }
      if (back.length > 0) {
        withSwapBack += 1;
        expect(back.length).toBe(block.length);
        expect(block.length).toBeGreaterThan(h.model.cap[b] - h.state.count[b]);
        for (const [g, t] of back) {
          expect(t).toBe(a);
          expect(h.state.tableOf[g]).toBe(b);
          expect(h.model.locked[g]).toBe(0);
          expect(h.model.family[g]).not.toBe(f);
        }
      } else {
        expect(block.length).toBeLessThanOrEqual(h.model.cap[b] - h.state.count[b]);
      }
    }
    expect(proposed).toBeGreaterThan(500);
    expect(withSwapBack).toBeGreaterThan(0);
  });
});

describe('move sampling', () => {
  it('samples kinds according to the move mix', () => {
    const h = lockedHarness(74);
    for (const [mix, kind] of [
      [{ relocate: 1, swap: 0, familyBlock: 0 }, MOVE_KIND.RELOCATE],
      [{ relocate: 0, swap: 1, familyBlock: 0 }, MOVE_KIND.SWAP],
      [{ relocate: 0, swap: 0, familyBlock: 1 }, MOVE_KIND.FAMILY_BLOCK],
    ]) {
      const thresholds = moveKindThresholds(mix);
      const rng = new Mulberry32(5);
      for (let i = 0; i < 300; i++) {
        const result = proposeMove(h.state, rng, h.move, thresholds, h.scratchA, h.scratchB);
        expect(result === kind || result === -1 - kind).toBe(true);
      }
    }
  });

  it('is deterministic for a given seed', () => {
    const h = lockedHarness(75);
    const record = (seed) => {
      const rng = new Mulberry32(seed);
      const out = [];
      for (let i = 0; i < 500; i++) {
        const kind = proposeMove(h.state, rng, h.move, h.thresholds, h.scratchA, h.scratchB);
        out.push(kind, ...movers(h.move).flat());
      }
      return out;
    };
    expect(record(42)).toEqual(record(42));
    expect(record(42)).not.toEqual(record(43));
  });

  it('proposes nothing when no move can exist', () => {
    const single = buildHarness(buildScenario({ tables: [{ capacity: 4 }], guests: [{ family: 0 }, { family: 0 }] }).snapshot);
    constructComplete(single);
    const rng = new Mulberry32(1);
    expect(proposeRelocate(single.state, rng, single.move)).toBe(false);
    expect(proposeSwap(single.state, rng, single.move)).toBe(false);
    expect(proposeFamilyBlock(single.state, rng, single.move, single.scratchA, single.scratchB)).toBe(false);

    const noFamilies = buildHarness(buildScenario({ tables: [{}, {}], guests: [{}, {}, {}] }).snapshot);
    constructComplete(noFamilies);
    expect(proposeFamilyBlock(noFamilies.state, rng, noFamilies.move, noFamilies.scratchA, noFamilies.scratchB)).toBe(false);

    const scenario = buildScenario({ tables: [{}, {}], guests: [{}, {}] });
    const allLocked = buildHarness(scenario.snapshot, {
      baselineAssignments: planFromPlacement(scenario, { 0: 0, 1: 1 }, { locked: [0, 1] }),
    });
    expect(proposeRelocate(allLocked.state, rng, allLocked.move)).toBe(false);
    expect(proposeSwap(allLocked.state, rng, allLocked.move)).toBe(false);
  });
});
