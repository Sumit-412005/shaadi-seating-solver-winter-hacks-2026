/**
 * Independent oracle for assignment explanations (`FR-13`, `AC-14`, `ARCHITECTURE.md` §8.6). It derives
 * the specific reasons — tag and wording — from the raw snapshot and the returned assignments only, never
 * from the solver model, so it can contradict `buildExplanations`.
 */
import { expect } from 'vitest';
import { EXPLANATION_TAG, RELATION_TYPE } from '@shaadi/domain';

const FALLBACK = [EXPLANATION_TAG.GENERAL_PLACEMENT, 'Seat meets all required seating rules; no more specific reason was identified'];

/** @param {{ explanations: Array<{ code: string }> }} assignment */
export const codesOf = (assignment) => assignment.explanations.map((e) => e.code);

/**
 * Specific reasons that apply to each assignment, in the documented order (never the generic fallback).
 * @param {{ snapshot: object, assignments: Array<object>, baselineAssignments?: Array<object> }} plan
 * @returns {Array<Array<[string, string]>>} One list of `[tag, text]` per assignment; texts have no final period.
 */
export function specificReasons({ snapshot, assignments, baselineAssignments = [] }) {
  const guestById = new Map(snapshot.guests.map((g) => [g.id, g]));
  const tableById = new Map(snapshot.tables.map((t) => [t.id, t]));
  const familyById = new Map(snapshot.families.map((f) => [f.id, f]));
  const tableOf = new Map(assignments.map((a) => [a.guestId, a.tableId]));
  const previous = new Map(baselineAssignments.map((a) => [a.guestId, a]));
  const friendsOf = new Map();
  for (const r of snapshot.relationships) {
    if (r.type !== RELATION_TYPE.FRIEND) continue;
    for (const [a, b] of [[r.guestIdA, r.guestIdB], [r.guestIdB, r.guestIdA]]) friendsOf.set(a, [...(friendsOf.get(a) ?? []), b]);
  }
  return assignments.map(({ guestId, tableId, seatNumber, isLocked }) => {
    const guest = guestById.get(guestId);
    const { label, zone } = tableById.get(tableId);
    const isFamily = (other) => Boolean(guest.familyId) && other.id !== guestId && other.familyId === guest.familyId;
    const isHere = (id) => tableOf.get(id) === tableId;
    // Only seated guests count: the other members of a family may be pending or have declined.
    const family = assignments.map((a) => guestById.get(a.guestId)).filter(isFamily);
    const familyHere = family.filter((g) => isHere(g.id)).length;
    // SP-02 ignores friend links inside one family (PROJECT_REQUIREMENTS.md §3.3).
    const friendsHere = (friendsOf.get(guestId) ?? []).filter((f) => isHere(f) && !isFamily(guestById.get(f))).length;
    const before = previous.get(guestId);

    const reasons = [];
    if (isLocked) reasons.push([EXPLANATION_TAG.LOCKED_BY_PLANNER, 'Seat locked by the planner']);
    if (guest.requiresWarmSeating) reasons.push([EXPLANATION_TAG.WARM_ZONE_REQUIRED, `Requires warm seating; placed at ${zone} table ${label}`]);
    if (guest.requiresWheelchair) reasons.push([EXPLANATION_TAG.WHEELCHAIR_SEAT_ASSIGNED, `Requires wheelchair access; placed in wheelchair seat ${seatNumber}`]);
    if (familyHere > 0) {
      reasons.push([EXPLANATION_TAG.FAMILY_COHESION, `Seated with ${familyHere} of ${family.length} other ${familyById.get(guest.familyId).name} members`]);
    }
    if (friendsHere > 0) reasons.push([EXPLANATION_TAG.FRIEND_GROUP, `Seated with ${friendsHere === 1 ? '1 friend' : `${friendsHere} friends`} at this table`]);
    // SP-03 covers only guests who do not already require warm seating (PROJECT_REQUIREMENTS.md §3.3).
    if (guest.preferredZone === zone && !guest.requiresWarmSeating) reasons.push([EXPLANATION_TAG.PREFERRED_ZONE_MATCH, `Seated in the preferred ${zone} zone`]);
    if (before?.tableId === tableId) {
      const kept = before.seatNumber === seatNumber ? 'table and seat' : 'table';
      reasons.push([EXPLANATION_TAG.PRESERVED_FROM_PREVIOUS_PLAN, `Kept at the same ${kept} as the previous plan`]);
    }
    return reasons;
  });
}

/**
 * `AC-14`: every assignment has at least one tag and a non-empty summary. Tags, messages and summary match
 * the oracle word for word, and the generic fallback stands alone exactly where the oracle finds no reason.
 * @param {{ snapshot: object, assignments: Array<object>, baselineAssignments?: Array<object> }} plan
 * @returns {number} Number of assignments that carry the generic fallback.
 */
export function expectExplained({ snapshot, assignments, baselineAssignments }) {
  for (const a of assignments) {
    expect(a.explanations.length, `explanations of ${a.guestId}`).toBeGreaterThanOrEqual(1);
    expect(a.explanationSummary, `summary of ${a.guestId}`).toEqual(expect.stringMatching(/^[A-Z].*\S\.$/));
  }
  const specific = specificReasons({ snapshot, assignments, baselineAssignments });
  const expected = specific.map((reasons) => (reasons.length > 0 ? reasons : [FALLBACK]));
  expect(assignments.map((a) => a.explanations)).toEqual(expected.map((reasons) => reasons.map(([code, text]) => ({ code, message: `${text}.` }))));
  // All reasons in one sentence: only the first one keeps its capital letter.
  const inSentence = (text, i) => (i === 0 ? text : text[0].toLowerCase() + text.slice(1));
  expect(assignments.map((a) => a.explanationSummary)).toEqual(expected.map((reasons) => `${reasons.map(([, text]) => text).map(inSentence).join('; ')}.`));
  return specific.filter((reasons) => reasons.length === 0).length;
}
