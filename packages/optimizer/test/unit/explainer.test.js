import { describe, expect, it } from 'vitest';
import { EXPLANATION_TAG } from '@shaadi/domain';
import { buildExplanations } from '../../src/explainer.js';
import { assignSeats } from '../../src/seatAssigner.js';
import { DRAFT_PRONE, NEUTRAL, WARM, buildScenario, planFromPlacement } from '../helpers/builders.js';
import { buildHarness } from '../helpers/harness.js';

// Guests: 0 locked + warm + wheelchair; 1, 2, 3 family 0 (1 and 2 together); 4 friend of 5 (same table);
// 6 prefers DRAFT_PRONE (matched); 7 prefers WARM (not matched); 8 has no need, link or preference.
const scenario = buildScenario({
  tables: [
    { capacity: 4, wheelchairSlots: 1, zone: WARM },
    { capacity: 4, zone: NEUTRAL },
    { capacity: 4, zone: DRAFT_PRONE },
  ],
  guests: [{ wc: true, warm: true }, { family: 0 }, { family: 0 }, { family: 0 }, {}, {}, { pref: DRAFT_PRONE }, { pref: WARM }, {}],
  friends: [[4, 5, 2]],
});
const tableOf = [0, 0, 0, 1, 1, 1, 2, 2, 2];

const GENERAL = {
  code: EXPLANATION_TAG.GENERAL_PLACEMENT,
  message: 'Seat meets all required seating rules; no more specific reason was identified.',
};

function explain({ baselinePlacement, hasBaseline, preserveSeats = hasBaseline, familyNames = scenario.snapshot.families.map((f) => [f.id, f.name]) }) {
  const baseline = planFromPlacement(scenario, baselinePlacement, { locked: [0] });
  const h = buildHarness(scenario.snapshot, { mode: preserveSeats ? 'INCREMENTAL' : 'FULL', baselineAssignments: baseline });
  const seatOf = assignSeats(h.model, tableOf, { preserveBaselineSeats: preserveSeats });
  return { ...buildExplanations(h.model, tableOf, seatOf, { familyNameById: new Map(familyNames), hasBaseline }), seatOf };
}

const codes = (items) => items.map((x) => x.code);

describe('assignment explanations', () => {
  it('derives tags from locks, needs, family, friends and zone preferences in a fixed order', () => {
    const { explanations, seatOf } = explain({ baselinePlacement: { 0: [0, 1] }, hasBaseline: false });
    expect(codes(explanations[0])).toEqual([
      EXPLANATION_TAG.LOCKED_BY_PLANNER,
      EXPLANATION_TAG.WARM_ZONE_REQUIRED,
      EXPLANATION_TAG.WHEELCHAIR_SEAT_ASSIGNED,
    ]);
    expect(explanations[0][1].message).toBe('Requires warm seating; placed at WARM table Table 1.');
    expect(explanations[0][2].message).toBe(`Requires wheelchair access; placed in wheelchair seat ${seatOf[0]}.`);
    expect(explanations[1]).toEqual([{ code: EXPLANATION_TAG.FAMILY_COHESION, message: 'Seated with 1 of 2 other Family 1 members.' }]);
    expect(explanations[2]).toEqual(explanations[1]);
    expect(explanations[4]).toEqual([{ code: EXPLANATION_TAG.FRIEND_GROUP, message: 'Seated with 1 friend at this table.' }]);
    expect(codes(explanations[6])).toEqual([EXPLANATION_TAG.PREFERRED_ZONE_MATCH]);
  });

  it('falls back to one generic, neutral explanation when no specific reason applies', () => {
    const { explanations } = explain({ baselinePlacement: { 0: [0, 1] }, hasBaseline: false });
    // Family seated elsewhere (3), preferred zone missed (7), nothing on record (8): same text for all.
    for (const g of [3, 7, 8]) expect(explanations[g], `guest ${g}`).toEqual([GENERAL]);
    // It stands alone: no guest with a specific reason gets it.
    for (const g of [0, 1, 2, 4, 5, 6]) expect(codes(explanations[g]), `guest ${g}`).not.toContain(GENERAL.code);
    // Honesty: it names no preference, need, relationship or history, and claims no optimality.
    expect(GENERAL.message).not.toMatch(/famil|friend|prefer|warm|wheelchair|zone|lock|previous|conflict|best|optimal/i);
  });

  it('summarizes all reasons of a guest in one sentence, in tag order', () => {
    const { explanations, summaries } = explain({ baselinePlacement: { 0: [0, 1], 4: [1, 1], 5: [1, 4] }, hasBaseline: true });
    expect(summaries).toHaveLength(tableOf.length);
    expect(summaries[0]).toBe(
      'Seat locked by the planner; requires warm seating; placed at WARM table Table 1; requires wheelchair access; ' +
        'placed in wheelchair seat 1; kept at the same table and seat as the previous plan.',
    );
    expect(summaries[4]).toBe('Seated with 1 friend at this table; kept at the same table and seat as the previous plan.');
    // One reason: the summary is that reason's message. No specific reason: it is the generic message.
    expect(summaries[1]).toBe('Seated with 1 of 2 other Family 1 members.');
    expect(summaries[6]).toBe('Seated in the preferred DRAFT_PRONE zone.');
    for (const g of [3, 7, 8]) expect(summaries[g], `guest ${g}`).toBe(GENERAL.message);
    // Honesty: no summary claims that a seat is the best possible one.
    for (const text of [...summaries, ...explanations.flat().map((e) => e.message)]) expect(text).not.toMatch(/best|optimal|ideal|perfect/i);
  });

  it('keeps names as they are written, and does without a family name that is not on record', () => {
    const summaryWith = (familyNames) => explain({ baselinePlacement: {}, hasBaseline: false, familyNames }).summaries[1];
    const [family] = scenario.snapshot.families;
    expect(summaryWith([[family.id, "d'Souza & शर्मा (bride's side)"]])).toBe("Seated with 1 of 2 other d'Souza & शर्मा (bride's side) members.");
    expect(summaryWith([])).toBe('Seated with 1 of 2 other family members.');
  });

  it('explains preserved assignments, distinguishing same seat from same table', () => {
    const { explanations, seatOf } = explain({ baselinePlacement: { 0: [0, 1], 3: [1, 4], 4: [1, 1], 7: [1, 2] }, hasBaseline: true });
    expect([seatOf[3], seatOf[4]]).toEqual([4, 1]);
    const sameSeat = { code: EXPLANATION_TAG.PRESERVED_FROM_PREVIOUS_PLAN, message: 'Kept at the same table and seat as the previous plan.' };
    expect(explanations[3].at(-1)).toEqual(sameSeat);
    expect(explanations[4].at(-1)).toEqual(sameSeat);
    // Guest 7 moved from table index 1 to table index 2: nothing preserved, so only the generic reason is left.
    expect(explanations[7]).toEqual([GENERAL]);
  });

  it('says "same table" when the table was kept but the seat changed', () => {
    // FULL mode with a baseline (SP-05 weight 0): seats are re-assigned, tables may still match.
    const { explanations, seatOf } = explain({ baselinePlacement: { 0: [0, 1], 3: [1, 4] }, hasBaseline: true, preserveSeats: false });
    expect(seatOf[3]).not.toBe(4);
    expect(explanations[3].at(-1)).toEqual({
      code: EXPLANATION_TAG.PRESERVED_FROM_PREVIOUS_PLAN,
      message: 'Kept at the same table as the previous plan.',
    });
  });
});
