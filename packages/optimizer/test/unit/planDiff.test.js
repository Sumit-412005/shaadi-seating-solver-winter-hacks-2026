import { describe, expect, it } from 'vitest';
import { computePlanDiff } from '../../src/index.js';
import { buildScenario, planFromPlacement } from '../helpers/builders.js';

const scenario = buildScenario({ tables: [{ capacity: 4 }, { capacity: 4 }], guests: Array.from({ length: 7 }, () => ({})) });
const id = (i) => scenario.guestIds[i];

describe('computePlanDiff', () => {
  const baseline = planFromPlacement(scenario, { 0: [0, 1], 1: [0, 2], 2: [1, 1], 3: [1, 2], 4: [1, 3] });
  const next = planFromPlacement(scenario, { 0: [0, 1], 1: [0, 3], 2: [0, 2], 3: [1, 2], 5: [1, 1], 6: [0, 4] });

  it('classifies added, removed, moved, reseated and unchanged guests', () => {
    const diff = computePlanDiff({ baselineAssignments: baseline, assignments: next });
    expect(diff.details.added).toEqual([id(5), id(6)]);
    expect(diff.details.removed).toEqual([id(4)]);
    expect(diff.details.moved).toEqual([
      { guestId: id(2), fromTableId: scenario.tableIds[1], toTableId: scenario.tableIds[0], fromSeatNumber: 1, toSeatNumber: 2 },
    ]);
    expect(diff.details.reseated).toEqual([{ guestId: id(1), tableId: scenario.tableIds[0], fromSeatNumber: 2, toSeatNumber: 3 }]);
    expect(diff.details.unchanged).toEqual([id(0), id(3)]);
    expect(diff.summary).toEqual({ added: 2, removed: 1, moved: 1, reseated: 1, unchanged: 2, unlockedDueToInvalidity: [], churnRate: 1 / 4 });
  });

  it('is independent of input order and uses the first canonical entry for duplicated guests', () => {
    const duplicate = { ...baseline[0], tableId: scenario.tableIds[1], seatNumber: 4 };
    const a = computePlanDiff({ baselineAssignments: [...baseline, duplicate], assignments: next });
    const b = computePlanDiff({ baselineAssignments: [duplicate, ...baseline].reverse(), assignments: [...next].reverse() });
    expect(a).toEqual(b);
  });

  it('reports sorted, unique unlocked guests and a zero churn rate when no guest is in both plans', () => {
    const diff = computePlanDiff({ baselineAssignments: [], assignments: next, unlockedDueToInvalidity: [id(3), id(1), id(3)] });
    expect(diff.summary.unlockedDueToInvalidity).toEqual([id(1), id(3)]);
    expect(diff.summary.churnRate).toBe(0);
    expect(diff.summary.added).toBe(next.length);
  });

  it('ignores malformed entries', () => {
    const diff = computePlanDiff({ baselineAssignments: [null, 5, { guestId: '' }, ...baseline], assignments: baseline });
    expect(diff.summary).toMatchObject({ added: 0, removed: 0, moved: 0, reseated: 0, unchanged: baseline.length });
  });
});
