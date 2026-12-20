import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OPTIMIZER_BUDGET,
  DEFAULT_WEIGHTS,
  DOMAIN_LIMITS,
  ENUM_VALUE_SETS,
  EVENT_STATUS,
  EXPLANATION_TAG,
  FRIEND_PRIORITY,
  HARD_CONSTRAINT_ID,
  ID_PREFIX,
  IMPORT_ENTITY_PREFIX,
  JOB_STATUS,
  OPTIMIZATION_MODE,
  PLAN_STATUS,
  RELATION_TYPE,
  RSVP_STATUS,
  SAFETY_TIMEOUT_MS,
  SLOT_TYPE,
  SOFT_PREFERENCE_ID,
  TABLE_SHAPE,
  TABLE_ZONE,
  TERMINAL_JOB_STATUSES,
} from '../src/index.js';

describe('domain enums and constants', () => {
  it('freezes enum objects deeply to prevent accidental mutation', () => {
    expect(Object.isFrozen(RSVP_STATUS)).toBe(true);
    expect(Object.isFrozen(TABLE_ZONE)).toBe(true);
    expect(Object.isFrozen(DEFAULT_WEIGHTS)).toBe(true);
    expect(Object.isFrozen(DEFAULT_WEIGHTS.FULL)).toBe(true);
    expect(Object.isFrozen(DOMAIN_LIMITS)).toBe(true);
    expect(() => {
      RSVP_STATUS.CONFIRMED = 'HACKED';
    }).toThrow();
  });

  it('defines all required enum members from ARCHITECTURE.md §4.1', () => {
    expect(Object.values(RSVP_STATUS)).toEqual(['CONFIRMED', 'PENDING', 'DECLINED']);
    expect(Object.values(TABLE_ZONE)).toEqual(['WARM', 'NEUTRAL', 'DRAFT_PRONE']);
    expect(Object.values(TABLE_SHAPE)).toEqual(['ROUND', 'RECTANGLE', 'HEAD']);
    expect(Object.values(SLOT_TYPE)).toEqual(['WHEELCHAIR', 'STANDARD']);
    expect(Object.values(RELATION_TYPE)).toEqual(['CONFLICT', 'FRIEND']);
    expect(Object.values(FRIEND_PRIORITY)).toEqual([1, 2, 3]);
    expect(Object.values(EVENT_STATUS)).toEqual(['ACTIVE', 'DELETING']);
    expect(Object.values(PLAN_STATUS)).toEqual(['STAGING', 'DRAFT', 'ACTIVE', 'ARCHIVED', 'ABANDONED']);
    expect(Object.values(HARD_CONSTRAINT_ID)).toEqual([
      'HC-01',
      'HC-02',
      'HC-03',
      'HC-04',
      'HC-05',
      'HC-06',
      'HC-07',
    ]);
    expect(Object.values(SOFT_PREFERENCE_ID)).toEqual(['SP-01', 'SP-02', 'SP-03', 'SP-04', 'SP-05']);
  });

  it('keeps every established explanation tag and adds one generic fallback (FR-13, ADR-014)', () => {
    const established = [
      'WARM_ZONE_REQUIRED',
      'WHEELCHAIR_SEAT_ASSIGNED',
      'FAMILY_COHESION',
      'FRIEND_GROUP',
      'PREFERRED_ZONE_MATCH',
      'LOCKED_BY_PLANNER',
      'PRESERVED_FROM_PREVIOUS_PLAN',
    ];
    expect(Object.values(EXPLANATION_TAG)).toEqual([...established, 'GENERAL_PLACEMENT']);
    // Plans store the string value, so no key may ever map to a different one.
    for (const [key, value] of Object.entries(EXPLANATION_TAG)) expect(value).toBe(key);
    expect(Object.isFrozen(EXPLANATION_TAG)).toBe(true);
  });

  it('defines FULL and INCREMENTAL default weights summing to 100', () => {
    const fullSum = Object.values(DEFAULT_WEIGHTS[OPTIMIZATION_MODE.FULL]).reduce((a, b) => a + b, 0);
    const incSum = Object.values(DEFAULT_WEIGHTS[OPTIMIZATION_MODE.INCREMENTAL]).reduce((a, b) => a + b, 0);
    expect(fullSum).toBe(100);
    expect(incSum).toBe(100);
    expect(DEFAULT_WEIGHTS.FULL['SP-05']).toBe(0);
    expect(DEFAULT_WEIGHTS.INCREMENTAL['SP-05']).toBe(30);
  });

  it('defines terminal job statuses and safety timeouts consistently', () => {
    expect(TERMINAL_JOB_STATUSES.has(JOB_STATUS.SUCCEEDED)).toBe(true);
    expect(TERMINAL_JOB_STATUSES.has(JOB_STATUS.INVALID_INPUT)).toBe(true);
    expect(TERMINAL_JOB_STATUSES.has(JOB_STATUS.INFEASIBLE)).toBe(true);
    expect(TERMINAL_JOB_STATUSES.has(JOB_STATUS.NO_SOLUTION_FOUND)).toBe(true);
    expect(TERMINAL_JOB_STATUSES.has(JOB_STATUS.FAILED)).toBe(true);
    expect(TERMINAL_JOB_STATUSES.has(JOB_STATUS.RUNNING)).toBe(false);

    expect(SAFETY_TIMEOUT_MS.FULL).toBe(60_000);
    expect(SAFETY_TIMEOUT_MS.INCREMENTAL).toBe(20_000);
    expect(DEFAULT_OPTIMIZER_BUDGET.restarts).toBe(3);
  });

  it('keeps ID prefixes and import entity prefixes consistent', () => {
    expect(ENUM_VALUE_SETS.ID_PREFIX.has(ID_PREFIX.EVENT)).toBe(true);
    expect(IMPORT_ENTITY_PREFIX.FAMILY).toBe(ID_PREFIX.FAMILY);
    expect(IMPORT_ENTITY_PREFIX.GUEST).toBe(ID_PREFIX.GUEST);
    expect(IMPORT_ENTITY_PREFIX.TABLE).toBe(ID_PREFIX.TABLE);
  });
});
