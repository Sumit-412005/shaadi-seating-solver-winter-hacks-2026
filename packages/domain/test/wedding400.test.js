import { describe, expect, it } from 'vitest';
import {
  InputValidationError,
  RSVP_STATUS,
  generateSampleWedding,
  groupGuestsByFamily,
  validateEventSnapshot,
} from '../src/index.js';

describe('generateSampleWedding({ seed })', () => {
  it('generates a valid default 400-confirmed-guest, 48-table wedding dataset', () => {
    const sample = generateSampleWedding({ seed: 20261218 });

    expect(validateEventSnapshot(sample).valid).toBe(true);
    expect(sample.tables.length).toBe(48);
    expect(sample.summary.demand.confirmedCount).toBe(400);
    expect(sample.summary.demand.pendingCount).toBe(24);
    expect(sample.summary.demand.declinedCount).toBe(16);
    expect(sample.families.length).toBeGreaterThanOrEqual(50);
    expect(sample.summary.conflictCount).toBeGreaterThanOrEqual(40);
    expect(sample.summary.friendCount).toBeGreaterThanOrEqual(60);

    // Wheelchair, warm-seating, and compound overlap requirements present & within supply
    expect(sample.summary.demand.confirmedWheelchair).toBeGreaterThanOrEqual(12);
    expect(sample.summary.demand.confirmedWarm).toBeGreaterThanOrEqual(40);
    expect(sample.summary.demand.confirmedWheelchairAndWarm).toBeGreaterThanOrEqual(3);

    expect(sample.summary.capacity.totalCapacity).toBeGreaterThanOrEqual(440);
    expect(sample.summary.capacity.warmCapacity).toBeGreaterThan(sample.summary.demand.confirmedWarm);
    expect(sample.summary.capacity.totalWheelchairSlots).toBeGreaterThan(sample.summary.demand.confirmedWheelchair);
    expect(sample.summary.capacity.warmWheelchairSlots).toBeGreaterThan(sample.summary.demand.confirmedWheelchairAndWarm);

    // "When everyone wants the same warm tables": preference + required demand exceeds warm supply
    const totalWarmDesire =
      sample.summary.demand.confirmedWarm + sample.summary.demand.confirmedWarmPreference;
    expect(totalWarmDesire).toBeGreaterThan(sample.summary.capacity.warmCapacity);

    // Includes at least one 4-member PENDING family for AC-06 late RSVP scenario
    const pendingGuests = sample.guests.filter((g) => g.rsvpStatus === RSVP_STATUS.PENDING);
    const { byFamilyId } = groupGuestsByFamily(pendingGuests);
    const hasFourMemberPendingFamily = [...byFamilyId.values()].some((members) => members.length >= 4);
    expect(hasFourMemberPendingFamily).toBe(true);
  });

  it('produces deep-equal datasets for the same seed', () => {
    const a = generateSampleWedding({ seed: 424242 });
    const b = generateSampleWedding({ seed: 424242 });
    expect(a).toEqual(b);

    const s1 = generateSampleWedding({ seed: 'winter-hacks-2026' });
    const s2 = generateSampleWedding({ seed: 'winter-hacks-2026' });
    expect(s1).toEqual(s2);
  });

  it('produces meaningfully different datasets for different seeds', () => {
    const a = generateSampleWedding({ seed: 101 });
    const b = generateSampleWedding({ seed: 202 });

    expect(a.event.id).not.toBe(b.event.id);
    expect(a.guests.map((g) => `${g.firstName} ${g.lastName}`)).not.toEqual(
      b.guests.map((g) => `${g.firstName} ${g.lastName}`),
    );
    expect(a.families.map((f) => f.name)).not.toEqual(b.families.map((f) => f.name));
    expect(a.relationships.map((r) => r.type)).not.toEqual(b.relationships.map((r) => r.type));
  });

  it('supports smaller configurable sample datasets', () => {
    const small = generateSampleWedding({
      seed: 7,
      confirmedGuests: 40,
      pendingGuests: 4,
      declinedGuests: 2,
      tableCount: 6,
    });
    expect(validateEventSnapshot(small).valid).toBe(true);
    expect(small.tables).toHaveLength(6);
    expect(small.summary.demand.confirmedCount).toBe(40);
    expect(small.summary.demand.pendingCount).toBe(4);
    expect(small.summary.demand.declinedCount).toBe(2);
  });

  it('rejects invalid generator options instead of silently creating invalid data', () => {
    expect(() => generateSampleWedding({ seed: Number.NaN })).toThrow(InputValidationError);
    expect(() => generateSampleWedding({ seed: '' })).toThrow(InputValidationError);
    expect(() => generateSampleWedding({ confirmedGuests: -1 })).toThrow(InputValidationError);
    expect(() => generateSampleWedding({ confirmedGuests: 950, pendingGuests: 100 })).toThrow(InputValidationError);
    expect(() => generateSampleWedding({ tableCount: 0 })).toThrow(InputValidationError);
    expect(() => generateSampleWedding({ confirmedGuests: 100, tableCount: 2 })).toThrow(InputValidationError);
  });
});
