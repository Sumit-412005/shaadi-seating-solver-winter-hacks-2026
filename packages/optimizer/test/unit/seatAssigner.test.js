import { describe, expect, it } from 'vitest';
import { InternalInvariantError, SLOT_TYPE, getTableSeatSlots } from '@shaadi/domain';
import { assignSeats } from '../../src/seatAssigner.js';
import { buildScenario, planFromPlacement } from '../helpers/builders.js';
import { buildHarness, materialize, oracleValidate } from '../helpers/harness.js';

function slotTypeOf(h, t, seat) {
  return getTableSeatSlots(h.model.tables[t])[seat - 1].slotType;
}

describe('Phase 3 seat assignment', () => {
  it('gives wheelchair users wheelchair seats and fills standard seats first', () => {
    // One table, 6 seats (1–2 wheelchair). Guest 0 uses a wheelchair; 1–4 do not.
    const h = buildHarness(buildScenario({ tables: [{ capacity: 6, wheelchairSlots: 2 }], guests: [{ wc: true }, {}, {}, {}, {}] }).snapshot);
    const seatOf = assignSeats(h.model, [0, 0, 0, 0, 0], { preserveBaselineSeats: false });
    expect(slotTypeOf(h, 0, seatOf[0])).toBe(SLOT_TYPE.WHEELCHAIR);
    for (let g = 1; g <= 4; g++) expect(slotTypeOf(h, 0, seatOf[g])).toBe(SLOT_TYPE.STANDARD);
    expect(new Set(seatOf).size).toBe(5);
  });

  it('uses a leftover wheelchair seat for a non-wheelchair guest only when standard seats run out', () => {
    const h = buildHarness(buildScenario({ tables: [{ capacity: 4, wheelchairSlots: 2 }], guests: [{}, {}, {}] }).snapshot);
    const seatOf = Array.from(assignSeats(h.model, [0, 0, 0], { preserveBaselineSeats: false }));
    expect(seatOf.filter((s) => s >= 3).length).toBe(2);
    expect(seatOf.filter((s) => s <= 2).length).toBe(1);
  });

  it('keeps locked seats and seats nobody else there', () => {
    const scenario = buildScenario({ tables: [{ capacity: 4, wheelchairSlots: 1 }], guests: [{}, {}, {}, { wc: true }] });
    const baseline = planFromPlacement(scenario, { 0: [0, 3] }, { locked: [0] });
    const h = buildHarness(scenario.snapshot, { baselineAssignments: baseline });
    const seatOf = assignSeats(h.model, [0, 0, 0, 0], { preserveBaselineSeats: false });
    expect(seatOf[0]).toBe(3);
    expect(seatOf[3]).toBe(1);
    expect(new Set(seatOf).size).toBe(4);
  });

  it('keeps baseline seats when preserving (SP-05) and reassigns them otherwise', () => {
    const scenario = buildScenario({ tables: [{ capacity: 5, wheelchairSlots: 2 }], guests: [{ wc: true }, {}, {}] });
    const baseline = planFromPlacement(scenario, { 0: [0, 2], 1: [0, 5], 2: [0, 4] });
    const h = buildHarness(scenario.snapshot, { mode: 'INCREMENTAL', baselineAssignments: baseline });
    expect(Array.from(assignSeats(h.model, [0, 0, 0], { preserveBaselineSeats: true }))).toEqual([2, 5, 4]);
    expect(Array.from(assignSeats(h.model, [0, 0, 0], { preserveBaselineSeats: false }))).toEqual([1, 3, 4]);
  });

  it("gives a newly arrived wheelchair user a wheelchair seat no retained guest is keeping", () => {
    // Guest 1 (not a wheelchair user) keeps wheelchair seat 1 from the baseline; guest 0 (wheelchair) is new here.
    const scenario = buildScenario({ tables: [{ capacity: 4, wheelchairSlots: 2 }, { capacity: 4, wheelchairSlots: 1 }], guests: [{ wc: true }, {}] });
    const baseline = planFromPlacement(scenario, { 0: [1, 1], 1: [0, 1] });
    const h = buildHarness(scenario.snapshot, { mode: 'INCREMENTAL', baselineAssignments: baseline });
    expect(Array.from(assignSeats(h.model, [0, 0], { preserveBaselineSeats: true }))).toEqual([2, 1]);
  });

  it('seats family members next to each other', () => {
    const scenario = buildScenario({ tables: [{ capacity: 6 }], guests: [{}, { family: 0 }, {}, { family: 0 }, {}, { family: 0 }] });
    const h = buildHarness(scenario.snapshot);
    const seatOf = assignSeats(h.model, [0, 0, 0, 0, 0, 0], { preserveBaselineSeats: false });
    const familySeats = [seatOf[1], seatOf[3], seatOf[5]].sort((a, b) => a - b);
    expect(familySeats[2] - familySeats[0]).toBe(2);
  });

  it('produces plans that satisfy HC-07 (valid, unique seats with matching slot types)', () => {
    const scenario = buildScenario({
      tables: [{ capacity: 3, wheelchairSlots: 1 }, { capacity: 4, wheelchairSlots: 2 }],
      guests: [{ wc: true }, {}, {}, { wc: true }, { wc: true }, {}, {}],
    });
    const h = buildHarness(scenario.snapshot);
    const tableOf = [0, 0, 0, 1, 1, 1, 1];
    expect(oracleValidate(h, materialize(h, tableOf)).violations).toEqual([]);
  });

  it('refuses table-level states that break capacity or wheelchair-seat invariants', () => {
    const h = buildHarness(buildScenario({ tables: [{ capacity: 2, wheelchairSlots: 1 }, { capacity: 4 }], guests: [{ wc: true }, { wc: true }, {}] }).snapshot);
    expect(() => assignSeats(h.model, [0, 0, 0], { preserveBaselineSeats: false })).toThrow(InternalInvariantError);
    expect(() => assignSeats(h.model, [0, 0, 1], { preserveBaselineSeats: false })).toThrow(InternalInvariantError);
    expect(() => assignSeats(h.model, [0, -1, 1], { preserveBaselineSeats: false })).toThrow(InternalInvariantError);
  });
});
