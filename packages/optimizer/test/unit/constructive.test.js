/**
 * Category A — Phase 1 construction (most-constrained-first greedy, bounded repair, backtracking).
 * Every successful construction is checked with the full validator on the materialized plan.
 */
import { describe, expect, it } from 'vitest';
import { MAX_GREEDY_PASSES, constructAssignment } from '../../src/constructive.js';
import { registryViolation } from '../../src/legality.js';
import { UNPLACED } from '../../src/state.js';
import { NEUTRAL, WARM, buildScenario, planFromPlacement } from '../helpers/builders.js';
import { buildHarness, materialize, oracleValidate } from '../helpers/harness.js';
import { richScenario } from '../helpers/scenarios.js';

/** Place spec guests (all confirmed, so spec index == solver index) as a pre-existing base. */
function preplace(h, placement) {
  for (const [g, t] of Object.entries(placement)) {
    h.move.reset().add(Number(g), t);
    expect(registryViolation(h.state, h.move)).toBeNull();
    h.state.apply(h.move);
  }
}

function construct(h, { queue, maxRepairSteps = 2000 } = {}) {
  const q = queue ?? Array.from({ length: h.model.G }, (_, g) => g).filter((g) => h.state.tableOf[g] === UNPLACED);
  return constructAssignment(h.state, { queue: q, maxRepairSteps });
}

function expectValidComplete(h) {
  expect(h.state.verify({ requireComplete: true })).toEqual([]);
  expect(oracleValidate(h, materialize(h, h.state.tableOf)).violations).toEqual([]);
}

describe('construction on ordinary and constrained instances', () => {
  it('seats an ordinary wedding with families, friends and preferences', () => {
    for (const seed of [1, 2, 3, 4]) {
      const h = buildHarness(richScenario(seed).snapshot);
      const result = construct(h);
      expect(result.success).toBe(true);
      expect(result.stats.usedBacktracking).toBe(false);
      expectValidComplete(h);
    }
  });

  it('fills every wheelchair seat with wheelchair users when demand equals supply', () => {
    const guests = [...Array.from({ length: 8 }, () => ({ wc: true })), ...Array.from({ length: 8 }, () => ({}))];
    const h = buildHarness(buildScenario({ tables: Array.from({ length: 4 }, () => ({ capacity: 4, wheelchairSlots: 2 })), guests }).snapshot);
    expect(construct(h).success).toBe(true);
    expectValidComplete(h);
    for (let t = 0; t < 4; t++) expect(h.state.wcCount[t]).toBe(2);
  });

  it('seats warm-required guests only at WARM tables when warm demand equals warm capacity', () => {
    const guests = [...Array.from({ length: 8 }, () => ({ warm: true })), ...Array.from({ length: 6 }, () => ({ pref: WARM }))];
    const tables = [{ zone: WARM }, { zone: WARM }, { zone: NEUTRAL }, { zone: NEUTRAL }];
    const h = buildHarness(buildScenario({ tables, guests }).snapshot);
    expect(construct(h).success).toBe(true);
    expectValidComplete(h);
    for (let g = 0; g < 8; g++) expect(h.model.warmTable[h.state.tableOf[g]]).toBe(1);
  });

  it('seats wheelchair + warm guests in wheelchair seats at WARM tables', () => {
    const tables = [
      { capacity: 4, wheelchairSlots: 2, zone: WARM },
      { capacity: 4, wheelchairSlots: 0, zone: WARM },
      { capacity: 4, wheelchairSlots: 2, zone: NEUTRAL },
    ];
    const guests = [{ wc: true, warm: true }, { wc: true, warm: true }, { warm: true }, { warm: true }, { wc: true }, { wc: true }, {}, {}, {}];
    const h = buildHarness(buildScenario({ tables, guests }).snapshot);
    expect(construct(h).success).toBe(true);
    expectValidComplete(h);
    expect(h.state.tableOf[0]).toBe(0);
    expect(h.state.tableOf[1]).toBe(0);
  });

  it('separates a conflict clique as large as the number of tables', () => {
    const clique = [0, 1, 2, 3];
    const conflicts = [];
    for (const x of clique) for (const y of clique) if (x < y) conflicts.push([x, y]);
    const h = buildHarness(
      buildScenario({ tables: Array.from({ length: 4 }, () => ({ capacity: 3 })), guests: Array.from({ length: 12 }, () => ({})), conflicts }).snapshot,
    );
    expect(construct(h).success).toBe(true);
    expectValidComplete(h);
    expect(new Set(clique.map((g) => h.state.tableOf[g])).size).toBe(4);
  });

  it('fills an exactly-full venue (confirmed guests == seats)', () => {
    // 47 spec guests, 3 of them PENDING/DECLINED: 44 confirmed for 44 seats.
    const h = buildHarness(richScenario(5, { guests: 47 }).snapshot);
    expect(h.model.G).toBe(Array.from(h.model.cap).reduce((s, c) => s + c, 0));
    expect(construct(h).success).toBe(true);
    expectValidComplete(h);
    for (let t = 0; t < h.model.T; t++) expect(h.state.count[t]).toBe(h.model.cap[t]);
  });

  it('never moves locked guests and respects wheelchair seats taken by locked non-wheelchair guests', () => {
    const scenario = buildScenario({
      tables: [{ capacity: 3, wheelchairSlots: 1 }, { capacity: 3, wheelchairSlots: 1 }, { capacity: 3 }],
      guests: [{}, { wc: true }, {}, {}, {}, {}],
    });
    // Guest 0 is locked into wheelchair seat 1 of table 0, so the wheelchair user must use table 1.
    const baseline = planFromPlacement(scenario, { 0: [0, 1] }, { locked: [0] });
    const h = buildHarness(scenario.snapshot, { baselineAssignments: baseline });
    expect(h.model.availWc[0]).toBe(0);
    expect(construct(h).success).toBe(true);
    expectValidComplete(h);
    expect(h.state.tableOf[0]).toBe(0);
    expect(h.state.tableOf[1]).toBe(1);
  });
});

describe('most-constrained-first ordering', () => {
  it('places the guest with the fewest feasible tables first, even when the static order says otherwise', () => {
    // Base: z at T0, family member f at T1, x1/x2 fill T2. A conflicts with x1, x2 (higher static rank)
    // and wants T1 (family); B conflicts with z and can only use T1. Static-only order would seat A at T1
    // and strand B; dynamic minimum-remaining-values seats B first without any repair.
    const [z, f, x1, x2, A, B] = [0, 1, 2, 3, 4, 5];
    const scenario = buildScenario({
      tables: [{ capacity: 2 }, { capacity: 2 }, { capacity: 2 }],
      guests: [{}, { family: 0 }, {}, {}, { family: 0 }, {}],
      conflicts: [[A, x1], [A, x2], [B, z]],
    });
    const h = buildHarness(scenario.snapshot);
    expect(h.model.staticRank[A]).toBeLessThan(h.model.staticRank[B]);
    preplace(h, { [z]: 0, [f]: 1, [x1]: 2, [x2]: 2 });
    const result = construct(h, { queue: [A, B] });
    expect(result.success).toBe(true);
    expect(result.stats).toMatchObject({ passes: 1, evictionRepairs: 0, chainRepairs: 0, usedBacktracking: false });
    expect(h.state.tableOf[B]).toBe(1);
    expect(h.state.tableOf[A]).toBe(0);
    expectValidComplete(h);
  });
});

describe('bounded repair and backtracking', () => {
  it('repairs by evicting one guest when the only WARM wheelchair table is full', () => {
    const scenario = buildScenario({
      tables: [{ capacity: 2, wheelchairSlots: 1, zone: WARM }, { capacity: 3 }],
      guests: [{}, {}, { wc: true, warm: true }],
    });
    const h = buildHarness(scenario.snapshot);
    preplace(h, { 0: 0, 1: 0 });
    const result = construct(h, { queue: [2] });
    expect(result.success).toBe(true);
    expect(result.stats.evictionRepairs).toBe(1);
    expect(h.state.tableOf[2]).toBe(0);
    expectValidComplete(h);
  });

  it('repairs with a two-step chain when the evicted guest also needs a full WARM table', () => {
    // T0 WARM (1 wheelchair seat) holds warm w1, w2; T2 WARM holds warm w3 and u. The new wheelchair+warm
    // guest needs T0: w1 must go to T2, which forces u to the empty neutral T1.
    const scenario = buildScenario({
      tables: [{ capacity: 2, wheelchairSlots: 1, zone: WARM }, { capacity: 2 }, { capacity: 2, zone: WARM }],
      guests: [{ warm: true }, { warm: true }, { warm: true }, {}, { wc: true, warm: true }],
    });
    const h = buildHarness(scenario.snapshot);
    preplace(h, { 0: 0, 1: 0, 2: 2, 3: 2 });
    const result = construct(h, { queue: [4] });
    expect(result.success).toBe(true);
    expect(result.stats.evictionRepairs).toBe(0);
    expect(result.stats.chainRepairs).toBe(1);
    expect(h.state.tableOf[4]).toBe(0);
    expect(h.state.tableOf[3]).toBe(1);
    expectValidComplete(h);
  });

  it('falls back to bounded backtracking when no one- or two-step repair exists', () => {
    // g (warm) can only sit at T0, where two guests it conflicts with are already seated.
    const scenario = buildScenario({
      tables: [{ capacity: 3, zone: WARM }, { capacity: 3 }],
      guests: [{}, {}, { warm: true }],
      conflicts: [[2, 0], [2, 1]],
    });
    const h = buildHarness(scenario.snapshot);
    preplace(h, { 0: 0, 1: 0 });
    const result = construct(h, { queue: [2] });
    expect(result.success).toBe(true);
    expect(result.stats.passes).toBe(MAX_GREEDY_PASSES);
    expect(result.stats.usedBacktracking).toBe(true);
    expect(result.stats.backtrackNodes).toBeGreaterThan(0);
    expect(h.state.tableOf[2]).toBe(0);
    expectValidComplete(h);
  });

  it('reports unplaceable guests (and seats nobody illegally) when the budget is exhausted', () => {
    const scenario = buildScenario({
      tables: [{ capacity: 3, zone: WARM }, { capacity: 3 }],
      guests: [{}, {}, { warm: true }],
      conflicts: [[2, 0], [2, 1]],
    });
    const h = buildHarness(scenario.snapshot);
    preplace(h, { 0: 0, 1: 0 });
    const base = Array.from(h.state.tableOf);
    const result = construct(h, { queue: [2], maxRepairSteps: 0 });
    expect(result.success).toBe(false);
    expect(result.unplaced.map((u) => u.guest)).toEqual([2]);
    expect(result.unplaced[0].blocking).toMatchObject({ 'HC-02': 1, 'HC-04': 1 });
    expect(result.stats.backtrackNodes).toBe(0);
    expect(result.stats.backtrackBudgetExhausted).toBe(true);
    expect(Array.from(h.state.tableOf)).toEqual(base);
    expect(h.state.verify()).toEqual([]);
  });

  it('fails without seating anyone illegally on an odd conflict cycle over two tables (no 2-colouring exists)', () => {
    const scenario = buildScenario({
      tables: [{ capacity: 5 }, { capacity: 5 }],
      guests: Array.from({ length: 5 }, () => ({})),
      conflicts: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 0]],
    });
    const h = buildHarness(scenario.snapshot);
    const result = construct(h);
    expect(result.success).toBe(false);
    expect(result.stats.usedBacktracking).toBe(true);
    expect(result.stats.backtrackBudgetExhausted).toBe(false);
    expect(result.unplaced.length).toBeGreaterThan(0);
    for (const u of result.unplaced) expect(u.blocking['HC-02']).toBe(2);
    expect(h.state.placed).toBe(0);
    expect(h.state.verify()).toEqual([]);
  });
});
