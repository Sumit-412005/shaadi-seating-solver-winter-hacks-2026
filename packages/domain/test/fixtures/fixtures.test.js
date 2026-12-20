import { describe, expect, it } from 'vitest';
import { validateEventSnapshot } from '../../src/index.js';
import { buildInfeasibleFixtures, buildInvalidInputFixtures } from './invalidAndInfeasible.js';

describe('reusable invalid and infeasible-looking fixtures (for M3)', () => {
  it('marks all invalid-input fixtures as invalid with the expected rule IDs', () => {
    const invalid = buildInvalidInputFixtures();

    const r1 = validateEventSnapshot(invalid.iv01WheelchairExceedsCapacity);
    expect(r1.valid).toBe(false);
    expect(r1.errors.some((e) => e.ruleId === 'IV-01')).toBe(true);

    const r2 = validateEventSnapshot(invalid.iv02DuplicatePair);
    expect(r2.valid).toBe(false);
    expect(r2.errors.some((e) => e.ruleId === 'IV-02')).toBe(true);

    const r3 = validateEventSnapshot(invalid.iv03BadEnum);
    expect(r3.valid).toBe(false);
    expect(r3.errors.some((e) => e.ruleId === 'IV-03')).toBe(true);

    const r4 = validateEventSnapshot(invalid.iv04MissingFamily);
    expect(r4.valid).toBe(false);
    expect(r4.errors.some((e) => e.ruleId === 'IV-04')).toBe(true);

    const r6 = validateEventSnapshot(invalid.iv06TooManyGuests);
    expect(r6.valid).toBe(false);
    expect(r6.errors.some((e) => e.ruleId === 'IV-06')).toBe(true);
  });

  it('passes input validity for all infeasible-looking fixtures (infeasibility is M3)', () => {
    const infeasible = buildInfeasibleFixtures();
    for (const fixture of Object.values(infeasible)) {
      const res = validateEventSnapshot(fixture);
      expect(res.valid).toBe(true);
      expect(res.errors).toEqual([]);
    }
  });
});
