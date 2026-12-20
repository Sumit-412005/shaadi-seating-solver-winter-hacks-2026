/**
 * Baseline retention (INCREMENTAL steps 2–4): prune non-confirmed/deleted guests, keep still-valid
 * assignments and re-queue everything else with the reason.
 */
import { describe, expect, it } from 'vitest';
import { compareIds } from '@shaadi/domain';
import { retainBaseline } from '../../src/reoptimizer.js';
import { DECLINED, NEUTRAL, WARM, buildScenario, planFromPlacement } from '../helpers/builders.js';
import { buildHarness } from '../helpers/harness.js';

const scenario = buildScenario({
  tables: [
    { capacity: 4, wheelchairSlots: 1, zone: WARM },
    { capacity: 4, zone: NEUTRAL },
    { capacity: 4, zone: NEUTRAL },
  ],
  guests: Array.from({ length: 11 }, () => ({})),
});
const ids = scenario.guestIds;
const baseline = planFromPlacement(
  scenario,
  { 0: [0, 1], 1: [0, 2], 2: [1, 1], 3: [1, 2], 4: [1, 3], 5: [1, 4], 6: [2, 1], 7: [2, 2], 8: [2, 3], 9: [2, 4], 10: [0, 3] },
  { locked: [0, 7] },
);

function retain(updatedSnapshot, baselineAssignments = baseline) {
  const h = buildHarness(updatedSnapshot, { mode: 'INCREMENTAL', baselineAssignments });
  const validIds = new Set(h.audit.validLocks.map((a) => a.guestId));
  const invalidLockGuestIds = [...new Set(h.audit.unlocked.map((u) => u.guestId).filter((x) => !validIds.has(x)))];
  const report = retainBaseline(h.state, { canonicalBaseline: h.baseline, validLocks: h.audit.validLocks, invalidLockGuestIds });
  expect(h.state.verify()).toEqual([]);
  return { h, report };
}

describe('retainBaseline', () => {
  it('keeps every still-valid assignment when nothing changed (valid locks are pinned separately)', () => {
    const { h, report } = retain(scenario.snapshot);
    expect(report.requeued).toEqual([]);
    expect(report.pruned).toEqual([]);
    expect(report.retained.length).toBe(9);
    expect(report.retained).not.toContain(ids[0]);
    expect(h.state.placed).toBe(11);
  });

  it('prunes guests who declined or were deleted (HC-06)', () => {
    const guests = scenario.snapshot.guests
      .filter((g) => g.id !== ids[3])
      .map((g) => (g.id === ids[2] ? { ...g, rsvpStatus: DECLINED } : g));
    const { report } = retain({ ...scenario.snapshot, guests });
    expect([...report.pruned].sort(compareIds)).toEqual([ids[2], ids[3]]);
  });

  it('re-queues assignments that became invalid, with the reason', () => {
    const tables = scenario.snapshot.tables
      .filter((t) => t.id !== scenario.tableIds[2]) // table 3 deleted: guests 6..9 lose their table
      .map((t, i) => (i === 1 ? { ...t, capacity: 3 } : t)); // table 2 shrinks: seat 4 (guest 5) disappears
    const guests = scenario.snapshot.guests.map((g, i) => {
      if (i === 1) return { ...g, requiresWheelchair: true }; // seat 2 at table 1 is not a wheelchair seat
      if (i === 3) return { ...g, requiresWarmSeating: true }; // table 2 is NEUTRAL
      return g;
    });
    const { report } = retain({ ...scenario.snapshot, guests, tables });
    const reasons = Object.fromEntries(report.requeued.map((r) => [r.guestId, r.reason]));
    expect(reasons[ids[1]]).toBe('HC-03');
    expect(reasons[ids[3]]).toBe('HC-04');
    expect(reasons[ids[5]]).toBe('INVALID_SEAT_NUMBER');
    for (const g of [6, 8, 9]) expect(reasons[ids[g]]).toBe('UNKNOWN_TABLE');
    // Guest 7's lock now points at a deleted table: unlocked and re-queued.
    expect(reasons[ids[7]]).toBe('LOCK_INVALIDATED');
  });

  it('re-queues the later guest of a new conflict pair and of a duplicated seat', () => {
    // Same IDs as `scenario` plus a new conflict between guests 2 and 4 (both seated at table 2).
    const withConflict = buildScenario({
      tables: scenario.snapshot.tables.map((t) => ({ capacity: t.capacity, wheelchairSlots: t.wheelchairSlots, zone: t.zone })),
      guests: Array.from({ length: 11 }, () => ({})),
      conflicts: [[2, 4]],
    });
    const duplicated = baseline.map((a) => (a.guestId === ids[9] ? { ...a, seatNumber: 3 } : a)); // same seat as guest 8
    const { report } = retain(withConflict.snapshot, duplicated);
    const reasons = Object.fromEntries(report.requeued.map((r) => [r.guestId, r.reason]));
    expect(reasons).toEqual({ [ids[4]]: 'HC-02', [ids[9]]: 'DUPLICATE_SEAT_SLOT' });
  });
});
