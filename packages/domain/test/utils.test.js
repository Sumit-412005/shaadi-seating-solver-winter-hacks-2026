import { describe, expect, it } from 'vitest';
import {
  ID_PREFIX,
  JOB_STATUS,
  PLAN_STATUS,
  RELATION_TYPE,
  RSVP_STATUS,
  TABLE_ZONE,
  buildRelationshipIndexes,
  computeEventCapacitySummary,
  computeGuestDemandSummary,
  createFamily,
  createGuest,
  createRelationship,
  createTable,
  generateId,
  getConfirmedGuests,
  getGuestFullName,
  getRingAdjacentSeats,
  groupGuestsByFamily,
  isPlanActivatable,
  isPlanStale,
  isTerminalJobStatus,
} from '../src/index.js';

describe('domain utilities', () => {
  it('computes capacity and demand summaries accurately', () => {
    const eventId = generateId(ID_PREFIX.EVENT);
    const tables = [
      createTable({ eventId, label: 'W1', capacity: 10, wheelchairSlots: 2, zone: TABLE_ZONE.WARM }),
      createTable({ eventId, label: 'N1', capacity: 8, wheelchairSlots: 1, zone: TABLE_ZONE.NEUTRAL }),
      createTable({ eventId, label: 'D1', capacity: 8, wheelchairSlots: 0, zone: TABLE_ZONE.DRAFT_PRONE }),
    ];

    expect(computeEventCapacitySummary(tables)).toEqual({
      totalTables: 3,
      warmTables: 1,
      neutralTables: 1,
      draftProneTables: 1,
      wheelchairTables: 2,
      totalCapacity: 26,
      warmCapacity: 10,
      nonWarmCapacity: 16,
      totalWheelchairSlots: 3,
      warmWheelchairSlots: 2,
      nonWarmWheelchairSlots: 1,
    });

    const guests = [
      createGuest({ eventId, firstName: 'A', requiresWheelchair: true, requiresWarmSeating: true }),
      createGuest({ eventId, firstName: 'B', requiresWheelchair: true, requiresWarmSeating: false }),
      createGuest({ eventId, firstName: 'C', requiresWarmSeating: true }),
      createGuest({ eventId, firstName: 'D', preferredZone: TABLE_ZONE.WARM }),
      createGuest({ eventId, firstName: 'E', rsvpStatus: RSVP_STATUS.PENDING, requiresWarmSeating: true }),
      createGuest({ eventId, firstName: 'F', rsvpStatus: RSVP_STATUS.DECLINED }),
    ];

    expect(getConfirmedGuests(guests)).toHaveLength(4);
    expect(computeGuestDemandSummary(guests)).toEqual({
      totalGuests: 6,
      confirmedCount: 4,
      pendingCount: 1,
      declinedCount: 1,
      confirmedWheelchair: 2,
      confirmedWarm: 2,
      confirmedWheelchairAndWarm: 1,
      confirmedWheelchairOnly: 1,
      confirmedWarmPreference: 1,
      pendingWheelchair: 0,
      pendingWarm: 1,
    });
  });

  it('groups families, indexes relationships, and formats guest names', () => {
    const eventId = generateId(ID_PREFIX.EVENT);
    const fam = createFamily({ eventId, name: 'Patel' });
    const g1 = createGuest({ eventId, firstName: 'Asha', lastName: 'Patel', familyId: fam.id });
    const g2 = createGuest({ eventId, firstName: 'Vikram', lastName: '', familyId: null });
    const g3 = createGuest({ eventId, firstName: 'Meera', lastName: 'Patel', familyId: fam.id });

    expect(getGuestFullName(g1)).toBe('Asha Patel');
    expect(getGuestFullName(g2)).toBe('Vikram');

    const grouped = groupGuestsByFamily([g1, g2, g3]);
    expect(grouped.byFamilyId.get(fam.id)).toHaveLength(2);
    expect(grouped.soloGuests.map((g) => g.id)).toEqual([g2.id]);

    const r1 = createRelationship({ eventId, guestIdA: g1.id, guestIdB: g2.id, type: RELATION_TYPE.CONFLICT });
    const r2 = createRelationship({ eventId, guestIdA: g2.id, guestIdB: g3.id, type: RELATION_TYPE.FRIEND, priority: 3 });
    const idx = buildRelationshipIndexes([r1, r2]);
    expect(idx.conflictsByGuest.get(g1.id)?.has(g2.id)).toBe(true);
    expect(idx.friendsByGuest.get(g3.id)?.get(g2.id)).toBe(3);
  });

  it('evaluates plan staleness, activatability, terminal job status, and ring adjacency', () => {
    expect(isPlanStale({ inputDataVersion: 3 }, { dataVersion: 4 })).toBe(true);
    expect(isPlanStale({ inputDataVersion: 4 }, { dataVersion: 4 })).toBe(false);

    expect(isPlanActivatable({ status: PLAN_STATUS.DRAFT })).toBe(true);
    expect(isPlanActivatable({ status: PLAN_STATUS.ARCHIVED })).toBe(true);
    expect(isPlanActivatable({ status: PLAN_STATUS.STAGING })).toBe(false);
    expect(isPlanActivatable({ status: PLAN_STATUS.ABANDONED })).toBe(false);

    expect(isTerminalJobStatus(JOB_STATUS.SUCCEEDED)).toBe(true);
    expect(isTerminalJobStatus(JOB_STATUS.VERIFYING)).toBe(false);

    expect(getRingAdjacentSeats(1, 10)).toEqual([10, 2]);
    expect(getRingAdjacentSeats(10, 10)).toEqual([9, 1]);
    expect(getRingAdjacentSeats(1, 2)).toEqual([2]);
    expect(getRingAdjacentSeats(1, 1)).toEqual([]);
    expect(getRingAdjacentSeats(0, 10)).toEqual([]);
  });
});
