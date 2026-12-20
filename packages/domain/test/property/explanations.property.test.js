/**
 * Explanations are plain data to the domain (`FR-13`): whatever an assignment carries — specific
 * tags, the generic fallback, or the empty list of a plan stored before the fallback existed —
 * factories and canonicalization keep it unchanged and never share it with the input. The same holds for
 * the one-sentence `explanationSummary` (`AC-14`).
 */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  EXPLANATION_TAG,
  ID_PREFIX,
  canonicalizeAssignments,
  canonicalizeSnapshot,
  createSeatAssignment,
  createWeddingEvent,
  generateId,
  sortAssignmentsBySeat,
} from '../../src/index.js';

const TIME = '2026-12-18T00:00:00.000Z';
const id = (prefix, i) => generateId(prefix, { timestampMs: 1_700_000_000_000 + i, randomBytes: new Uint8Array(10) });
const event = createWeddingEvent({ id: id(ID_PREFIX.EVENT, 0), ownerId: 'usr_test', name: 'Explanations', createdAt: TIME, updatedAt: TIME });

const explanationsArb = fc.array(
  fc.record({ code: fc.constantFrom(...Object.values(EXPLANATION_TAG)), message: fc.string({ maxLength: 60 }) }),
  { maxLength: 4 },
);

const summaryArb = fc.option(fc.string({ maxLength: 60 }), { nil: null });

/** A plan (one assignment per guest) in arbitrary order. */
const planArb = fc.uniqueArray(fc.nat(500), { minLength: 1, maxLength: 12 }).chain((guestNumbers) =>
  fc.tuple(
    ...guestNumbers.map((g) =>
      fc.record({ explanations: explanationsArb, summary: summaryArb, table: fc.nat(3), seatNumber: fc.integer({ min: 1, max: 10 }) }).map(({ explanations, summary, table, seatNumber }) =>
        createSeatAssignment({
          planId: id(ID_PREFIX.PLAN, 0),
          eventId: event.id,
          guestId: id(ID_PREFIX.GUEST, g),
          tableId: id(ID_PREFIX.TABLE, table),
          seatNumber,
          explanations,
          explanationSummary: summary,
          updatedAt: TIME,
        }),
      ),
    ),
  ),
);

const byGuest = (assignments) => Object.fromEntries(assignments.map((a) => [a.guestId, [a.explanations, a.explanationSummary]]));

describe('explanations through the domain (property-based)', () => {
  it('the factory keeps any list of valid tags, in order, and any summary', async () => {
    await fc.assert(
      fc.property(explanationsArb, summaryArb, (explanations, explanationSummary) => {
        const assignment = createSeatAssignment({ planId: 'p', eventId: 'e', guestId: 'g', tableId: 't', seatNumber: 1, explanations, explanationSummary });
        expect(assignment.explanationSummary).toBe(explanationSummary);
        expect(assignment.explanations).toEqual(explanations);
        expect(assignment.explanations).not.toBe(explanations);
      }),
      { numRuns: 200 },
    );
  });

  it('canonicalization reorders assignments but never changes, shares or loses an explanation', async () => {
    const transforms = {
      canonicalizeAssignments,
      sortAssignmentsBySeat,
      canonicalizeSnapshot: (baselineAssignments) => canonicalizeSnapshot({ event, baselineAssignments }).baselineAssignments,
    };
    const seen = { fallback: 0, empty: 0 };
    await fc.assert(
      fc.property(planArb, fc.constantFrom(...Object.keys(transforms)), (plan, name) => {
        const original = structuredClone(plan);
        seen.fallback += plan.some((a) => a.explanations.some((e) => e.code === EXPLANATION_TAG.GENERAL_PLACEMENT)) ? 1 : 0;
        seen.empty += plan.some((a) => a.explanations.length === 0) ? 1 : 0;

        const result = transforms[name](plan);
        expect(byGuest(result)).toEqual(byGuest(original));
        expect(transforms[name]([...plan].reverse())).toEqual(result);
        expect(transforms[name](result)).toEqual(result);

        for (const a of result) for (const e of a.explanations) e.message = 'changed';
        expect(plan).toEqual(original);
      }),
      { numRuns: 300 },
    );
    // Guard against a vacuous property.
    expect(seen.fallback).toBeGreaterThan(5);
    expect(seen.empty).toBeGreaterThan(5);
  });
});
