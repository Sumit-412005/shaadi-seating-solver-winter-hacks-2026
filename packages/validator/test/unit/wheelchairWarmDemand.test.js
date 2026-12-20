/**
 * Wheelchair access, a warm table and the wish for a warm table are three different things. A shortage of
 * wheelchair seats must not be reported as a shortage of warm seats (`ARCHITECTURE.md` §7.1, `F2`-`F5`).
 */
import { TABLE_ZONE } from '@shaadi/domain';
import { describe, expect, it } from 'vitest';
import { checkFeasibility } from '../../src/index.js';
import { isBruteForceFeasible } from '../helpers/oracles.js';
import { makeTestAssignment, makeTestEvent, makeTestGuest, makeTestTable } from '../helpers/builders.js';

const { WARM, NEUTRAL } = TABLE_ZONE;
const WHEELCHAIR = { requiresWheelchair: true };
const BOTH = { requiresWheelchair: true, requiresWarmSeating: true };
const WARMTH = { requiresWarmSeating: true };

function makeSnapshot(guests, tables) {
  const event = makeTestEvent(301, 'Wheelchair and warmth');
  return {
    event,
    families: [],
    guests: guests.map((fields, i) => makeTestGuest(event.id, i + 1, fields)),
    tables: tables.map((fields, i) => makeTestTable(event.id, i + 1, fields)),
    relationships: [],
  };
}

/** Outcome, `[needed, available]` of F1-F5 and the failed checks with their deficits. Brute force has to agree. */
function report(snapshot, baselineAssignments = []) {
  const { outcome, checks, blockers } = checkFeasibility({ snapshot, baselineAssignments });
  if (snapshot.guests.length <= 8) expect(isBruteForceFeasible(snapshot, baselineAssignments)).toBe(outcome === 'FEASIBLE');
  return {
    outcome,
    ...Object.fromEntries(checks.slice(0, 5).map((c) => [c.check, [c.required, c.available]])),
    failed: Object.fromEntries(blockers.map((b) => [b.check, b.deficit])),
  };
}

describe('wheelchair users who do not need warmth', () => {
  it('lack one wheelchair seat, and no warm seat (the event of 2026-12-19)', () => {
    const snapshot = makeSnapshot([WHEELCHAIR, {}, {}, WHEELCHAIR, {}, {}, {}, {}], [{ capacity: 10, wheelchairSlots: 1, zone: NEUTRAL }]);
    expect(report(snapshot)).toEqual({ outcome: 'INFEASIBLE', F1: [8, 10], F2: [2, 1], F3: [0, 0], F4: [0, 0], F5: [0, 0], failed: { F2: 1 } });
  });

  it('do not need warm seats at a warm table without a wheelchair seat either', () => {
    const snapshot = makeSnapshot(Array(4).fill(WHEELCHAIR), [{ capacity: 4, wheelchairSlots: 1, zone: NEUTRAL }, { capacity: 2, wheelchairSlots: 0, zone: WARM }]);
    expect(report(snapshot)).toEqual({ outcome: 'INFEASIBLE', F1: [4, 6], F2: [4, 1], F3: [0, 2], F4: [0, 0], F5: [0, 2], failed: { F2: 3 } });
  });

  it('take a warm seat only where it is the last wheelchair seat', () => {
    const tables = [{ capacity: 4, wheelchairSlots: 1, zone: NEUTRAL }, { capacity: 2, wheelchairSlots: 1, zone: WARM }];
    expect(report(makeSnapshot([WHEELCHAIR, WHEELCHAIR, WARMTH], tables))).toMatchObject({ outcome: 'FEASIBLE', F3: [1, 2], F4: [0, 1], F5: [2, 2] });
    // One more guest who needs warmth: F1-F4 pass, and only F5 finds the proof.
    expect(report(makeSnapshot([WHEELCHAIR, WHEELCHAIR, WARMTH, WARMTH], tables))).toMatchObject({ outcome: 'INFEASIBLE', F5: [3, 2], failed: { F5: 1 } });
  });

  it('create no demand for warm seats by preferring a warm table', () => {
    const tables = [{ capacity: 4, wheelchairSlots: 1, zone: NEUTRAL }];
    const wish = makeSnapshot([{ ...WHEELCHAIR, requiresWarmSeating: false, preferredZone: WARM }], tables);
    expect(report(wish)).toMatchObject({ outcome: 'FEASIBLE', F2: [1, 1], F3: [0, 0], F4: [0, 0], F5: [0, 0], failed: {} });
    const { stats, warnings } = checkFeasibility({ snapshot: wish });
    expect(stats.demand).toMatchObject({ confirmedWarm: 0, confirmedWheelchairAndWarm: 0, confirmedWarmPreference: 1 });
    expect(warnings.map((w) => w.code)).toEqual(['WARM_PREFERENCE_DEMAND_EXCEEDS_SUPPLY']);
  });
});

describe('wheelchair users who need warmth', () => {
  it('count for both needs, and only they do', () => {
    const snapshot = makeSnapshot([BOTH, WHEELCHAIR], [{ capacity: 4, wheelchairSlots: 1, zone: WARM }, { capacity: 4, wheelchairSlots: 1, zone: NEUTRAL }]);
    expect(report(snapshot)).toEqual({ outcome: 'FEASIBLE', F1: [2, 8], F2: [2, 2], F3: [1, 4], F4: [1, 1], F5: [1, 4], failed: {} });
  });

  it('are short of warm wheelchair seats, although warm seats and wheelchair seats are free', () => {
    const snapshot = makeSnapshot([BOTH, BOTH], [{ capacity: 4, wheelchairSlots: 0, zone: WARM }, { capacity: 4, wheelchairSlots: 2, zone: NEUTRAL }]);
    expect(report(snapshot)).toEqual({ outcome: 'INFEASIBLE', F1: [2, 8], F2: [2, 2], F3: [2, 4], F4: [2, 0], F5: [2, 4], failed: { F4: 2 } });
  });

  it('are short of every kind of warm seat without a warm table', () => {
    const snapshot = makeSnapshot([BOTH, BOTH], [{ capacity: 10, wheelchairSlots: 1, zone: NEUTRAL }]);
    expect(report(snapshot)).toEqual({ outcome: 'INFEASIBLE', F1: [2, 10], F2: [2, 1], F3: [2, 0], F4: [2, 0], F5: [2, 0], failed: { F2: 1, F3: 2, F4: 2, F5: 2, F7: 1 } });
  });
});

it('a wheelchair seat at a warm table that is locked already is not counted as a way out', () => {
  const snapshot = makeSnapshot([WHEELCHAIR, WHEELCHAIR], [{ capacity: 3, wheelchairSlots: 1, zone: WARM }]);
  const lock = makeTestAssignment({ eventId: snapshot.event.id, guestId: snapshot.guests[0].id, table: snapshot.tables[0], seatNumber: 1, isLocked: true });
  expect(report(snapshot, [lock])).toEqual({ outcome: 'INFEASIBLE', F1: [1, 2], F2: [1, 0], F3: [0, 2], F4: [0, 0], F5: [0, 2], failed: { F2: 1 } });
});

it.each(['false', 'true', 0, 1, null, undefined])('a stored flag with the value %j is invalid input, not a guess', (value) => {
  for (const field of ['requiresWheelchair', 'requiresWarmSeating']) {
    const snapshot = makeSnapshot([{}], [{ capacity: 4 }]);
    snapshot.guests[0][field] = value;
    const { outcome, inputErrors, checks } = checkFeasibility({ snapshot });
    expect({ outcome, checks, errors: inputErrors.map(({ code, field: name }) => [code, name]) }).toEqual({ outcome: 'INVALID_INPUT', checks: [], errors: [['INVALID_BOOLEAN', field]] });
  }
});
