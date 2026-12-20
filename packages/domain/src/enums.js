/**
 * Deep-freeze an object graph in-place.
 * @template T
 * @param {T} value
 * @returns {Readonly<T>}
 */
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const prop of Object.values(value)) {
      deepFreeze(prop);
    }
  }
  return value;
}

/** @enum {'CONFIRMED'|'PENDING'|'DECLINED'} */
export const RSVP_STATUS = deepFreeze({
  CONFIRMED: 'CONFIRMED',
  PENDING: 'PENDING',
  DECLINED: 'DECLINED',
});

/** @enum {'WARM'|'NEUTRAL'|'DRAFT_PRONE'} */
export const TABLE_ZONE = deepFreeze({
  WARM: 'WARM',
  NEUTRAL: 'NEUTRAL',
  DRAFT_PRONE: 'DRAFT_PRONE',
});

/** @enum {'ROUND'|'RECTANGLE'|'HEAD'} */
export const TABLE_SHAPE = deepFreeze({
  ROUND: 'ROUND',
  RECTANGLE: 'RECTANGLE',
  HEAD: 'HEAD',
});

/** @enum {'WHEELCHAIR'|'STANDARD'} */
export const SLOT_TYPE = deepFreeze({
  WHEELCHAIR: 'WHEELCHAIR',
  STANDARD: 'STANDARD',
});

/** @enum {'CONFLICT'|'FRIEND'} */
export const RELATION_TYPE = deepFreeze({
  CONFLICT: 'CONFLICT',
  FRIEND: 'FRIEND',
});

/** @enum {1|2|3} */
export const FRIEND_PRIORITY = deepFreeze({
  NORMAL: 1,
  HIGH: 2,
  VERY_HIGH: 3,
});

/** @enum {'BRIDE'|'GROOM'|'MUTUAL'|'OTHER'} */
export const FAMILY_SIDE = deepFreeze({
  BRIDE: 'BRIDE',
  GROOM: 'GROOM',
  MUTUAL: 'MUTUAL',
  OTHER: 'OTHER',
});

/** @enum {'NONE'|'VIP'|'HEAD_TABLE'} */
export const VIP_TIER = deepFreeze({
  NONE: 'NONE',
  VIP: 'VIP',
  HEAD_TABLE: 'HEAD_TABLE',
});

/** @enum {'FULL'|'INCREMENTAL'} */
export const OPTIMIZATION_MODE = deepFreeze({
  FULL: 'FULL',
  INCREMENTAL: 'INCREMENTAL',
});

/** @enum {string} */
export const JOB_STATUS = deepFreeze({
  QUEUED: 'QUEUED',
  VALIDATING: 'VALIDATING',
  RUNNING: 'RUNNING',
  VERIFYING: 'VERIFYING',
  SUCCEEDED: 'SUCCEEDED',
  INVALID_INPUT: 'INVALID_INPUT',
  INFEASIBLE: 'INFEASIBLE',
  NO_SOLUTION_FOUND: 'NO_SOLUTION_FOUND',
  FAILED: 'FAILED',
});

/** @type {ReadonlySet<string>} */
export const TERMINAL_JOB_STATUSES = Object.freeze(
  new Set([
    JOB_STATUS.SUCCEEDED,
    JOB_STATUS.INVALID_INPUT,
    JOB_STATUS.INFEASIBLE,
    JOB_STATUS.NO_SOLUTION_FOUND,
    JOB_STATUS.FAILED,
  ]),
);

/** @enum {'STAGING'|'DRAFT'|'ACTIVE'|'ARCHIVED'|'ABANDONED'} */
export const PLAN_STATUS = deepFreeze({
  STAGING: 'STAGING',
  DRAFT: 'DRAFT',
  ACTIVE: 'ACTIVE',
  ARCHIVED: 'ARCHIVED',
  ABANDONED: 'ABANDONED',
});

/** @type {ReadonlySet<string>} */
export const ACTIVATABLE_PLAN_STATUSES = Object.freeze(
  new Set([PLAN_STATUS.DRAFT, PLAN_STATUS.ARCHIVED]),
);

/** @enum {'ITERATION_BUDGET'|'PLATEAU'|'SAFETY_TIMEOUT'} */
export const TERMINATION_REASON = deepFreeze({
  ITERATION_BUDGET: 'ITERATION_BUDGET',
  PLATEAU: 'PLATEAU',
  SAFETY_TIMEOUT: 'SAFETY_TIMEOUT',
});

/** @enum {'ACTIVE'|'DELETING'} */
export const EVENT_STATUS = deepFreeze({
  ACTIVE: 'ACTIVE',
  DELETING: 'DELETING',
});

/** @enum {'IN_PROGRESS'|'COMPLETED'|'PARTIAL_FAILURE'} */
export const IMPORT_STATUS = deepFreeze({
  IN_PROGRESS: 'IN_PROGRESS',
  COMPLETED: 'COMPLETED',
  PARTIAL_FAILURE: 'PARTIAL_FAILURE',
});

/** @enum {string} */
export const HISTORY_ACTION = deepFreeze({
  PLAN_GENERATED: 'PLAN_GENERATED',
  PLAN_REOPTIMIZED: 'PLAN_REOPTIMIZED',
  PLAN_ACTIVATED: 'PLAN_ACTIVATED',
  MANUAL_MOVE: 'MANUAL_MOVE',
  MANUAL_SWAP: 'MANUAL_SWAP',
  SEAT_LOCK_TOGGLED: 'SEAT_LOCK_TOGGLED',
  RSVP_UPDATED: 'RSVP_UPDATED',
  DATA_IMPORTED: 'DATA_IMPORTED',
});

/** @enum {'MOVE'|'SWAP'|'TOGGLE_LOCK'} */
export const ADJUSTMENT_TYPE = deepFreeze({
  MOVE: 'MOVE',
  SWAP: 'SWAP',
  TOGGLE_LOCK: 'TOGGLE_LOCK',
});

/** @enum {string} */
export const HARD_CONSTRAINT_ID = deepFreeze({
  HC_01: 'HC-01',
  HC_02: 'HC-02',
  HC_03: 'HC-03',
  HC_04: 'HC-04',
  HC_05: 'HC-05',
  HC_06: 'HC-06',
  HC_07: 'HC-07',
});

/** @enum {string} */
export const SOFT_PREFERENCE_ID = deepFreeze({
  SP_01: 'SP-01',
  SP_02: 'SP-02',
  SP_03: 'SP-03',
  SP_04: 'SP-04',
  SP_05: 'SP-05',
});

/** @enum {string} */
export const INPUT_VALIDITY_RULE_ID = deepFreeze({
  IV_01: 'IV-01',
  IV_02: 'IV-02',
  IV_03: 'IV-03',
  IV_04: 'IV-04',
  IV_05: 'IV-05',
  IV_06: 'IV-06',
});

/** @enum {string} */
export const VIOLATION_CODE = deepFreeze({
  CAPACITY_EXCEEDED: 'CAPACITY_EXCEEDED',
  CONFLICT_SAME_TABLE: 'CONFLICT_SAME_TABLE',
  WHEELCHAIR_VIOLATION: 'WHEELCHAIR_VIOLATION',
  WARM_SEATING_VIOLATION: 'WARM_SEATING_VIOLATION',
  UNSEATED_CONFIRMED_GUEST: 'UNSEATED_CONFIRMED_GUEST',
  DUPLICATE_GUEST_ASSIGNMENT: 'DUPLICATE_GUEST_ASSIGNMENT',
  NON_CONFIRMED_GUEST_SEATED: 'NON_CONFIRMED_GUEST_SEATED',
  INVALID_SEAT_NUMBER: 'INVALID_SEAT_NUMBER',
  SLOT_TYPE_MISMATCH: 'SLOT_TYPE_MISMATCH',
  DUPLICATE_SEAT_SLOT: 'DUPLICATE_SEAT_SLOT',
  UNKNOWN_REFERENCE: 'UNKNOWN_REFERENCE',
});

/** @enum {string} */
export const FEASIBILITY_CHECK_ID = deepFreeze({
  F1: 'F1',
  F2: 'F2',
  F3: 'F3',
  F4: 'F4',
  F5: 'F5',
  F6: 'F6',
  F7: 'F7',
  F8: 'F8',
});

/** @enum {string} */
export const FEASIBILITY_WARNING_CODE = deepFreeze({
  PENDING_DEMAND_EXCEEDS_SPARE: 'PENDING_DEMAND_EXCEEDS_SPARE',
  HIGH_CONFLICT_DEGREE: 'HIGH_CONFLICT_DEGREE',
  WARM_PREFERENCE_DEMAND_EXCEEDS_SUPPLY: 'WARM_PREFERENCE_DEMAND_EXCEEDS_SUPPLY',
  NO_CONFIRMED_GUESTS: 'NO_CONFIRMED_GUESTS',
});

/**
 * Reasons shown for a seat assignment (`FR-13`). `GENERAL_PLACEMENT` is the generic fallback: it is
 * used alone, only when no specific tag applies, and names no reason (`ADR-014`).
 * @enum {string}
 */
export const EXPLANATION_TAG = deepFreeze({
  WARM_ZONE_REQUIRED: 'WARM_ZONE_REQUIRED',
  WHEELCHAIR_SEAT_ASSIGNED: 'WHEELCHAIR_SEAT_ASSIGNED',
  FAMILY_COHESION: 'FAMILY_COHESION',
  FRIEND_GROUP: 'FRIEND_GROUP',
  PREFERRED_ZONE_MATCH: 'PREFERRED_ZONE_MATCH',
  LOCKED_BY_PLANNER: 'LOCKED_BY_PLANNER',
  PRESERVED_FROM_PREVIOUS_PLAN: 'PRESERVED_FROM_PREVIOUS_PLAN',
  GENERAL_PLACEMENT: 'GENERAL_PLACEMENT',
});

/** @enum {string} */
export const ID_PREFIX = deepFreeze({
  EVENT: 'evt',
  FAMILY: 'fam',
  GUEST: 'gst',
  RELATIONSHIP: 'rel',
  TABLE: 'tbl',
  PLAN: 'pln',
  JOB: 'job',
  IMPORT: 'imp',
  HISTORY: 'his',
});

/** @enum {string} */
export const ENTITY_TYPE = deepFreeze({
  EVENT: 'EVENT',
  FAMILY: 'FAMILY',
  GUEST: 'GUEST',
  RELATIONSHIP: 'RELATIONSHIP',
  TABLE: 'TABLE',
  PLAN: 'PLAN',
  JOB: 'JOB',
  IMPORT: 'IMPORT',
  HISTORY: 'HISTORY',
});

/**
 * Mapping of importable entity types to their ID prefixes.
 * @type {Readonly<Record<string, string>>}
 */
export const IMPORT_ENTITY_PREFIX = deepFreeze({
  [ENTITY_TYPE.FAMILY]: ID_PREFIX.FAMILY,
  [ENTITY_TYPE.GUEST]: ID_PREFIX.GUEST,
  [ENTITY_TYPE.TABLE]: ID_PREFIX.TABLE,
});

export const DOMAIN_LIMITS = deepFreeze({
  TABLE_MIN_CAPACITY: 1,
  TABLE_MAX_CAPACITY: 30,
  MAX_GUESTS_PER_EVENT: 1000,
  MAX_TABLES_PER_EVENT: 200,
  MAX_RELATIONSHIPS_PER_EVENT: 5000,
  MAX_FAMILIES_PER_EVENT: 500,
  MAX_BATCH_RSVP_UPDATES: 50,
  MAX_IMPORT_GUESTS: 500,
  MAX_IMPORT_FAMILIES: 200,
  MAX_IMPORT_TABLES: 200,
  MAX_IMPORT_RELATIONSHIPS: 2000,
  MIN_WEIGHT: 0,
  MAX_WEIGHT: 100,
  MIN_COMFORTABLE_FILL: 0.6,
  MAX_NAME_LENGTH: 120,
  MAX_LABEL_LENGTH: 60,
  MAX_NOTES_LENGTH: 500,
  MAX_EXTERNAL_ID_LENGTH: 120,
  MAX_COLOR_TAG_LENGTH: 32,
});

export const DEFAULT_WEIGHTS = deepFreeze({
  [OPTIMIZATION_MODE.FULL]: {
    [SOFT_PREFERENCE_ID.SP_01]: 40,
    [SOFT_PREFERENCE_ID.SP_02]: 25,
    [SOFT_PREFERENCE_ID.SP_03]: 20,
    [SOFT_PREFERENCE_ID.SP_04]: 15,
    [SOFT_PREFERENCE_ID.SP_05]: 0,
  },
  [OPTIMIZATION_MODE.INCREMENTAL]: {
    [SOFT_PREFERENCE_ID.SP_01]: 30,
    [SOFT_PREFERENCE_ID.SP_02]: 20,
    [SOFT_PREFERENCE_ID.SP_03]: 10,
    [SOFT_PREFERENCE_ID.SP_04]: 10,
    [SOFT_PREFERENCE_ID.SP_05]: 30,
  },
});

export const DEFAULT_OPTIMIZER_BUDGET = deepFreeze({
  restarts: 3,
  iterationsPerRestart: 150_000,
  incrementalIterations: 40_000,
  plateauIterations: 25_000,
  maxRepairSteps: 2000,
});

export const SAFETY_TIMEOUT_MS = deepFreeze({
  [OPTIMIZATION_MODE.FULL]: 60_000,
  [OPTIMIZATION_MODE.INCREMENTAL]: 20_000,
});

export const ENUM_VALUE_SETS = Object.freeze({
  RSVP_STATUS: Object.freeze(new Set(Object.values(RSVP_STATUS))),
  TABLE_ZONE: Object.freeze(new Set(Object.values(TABLE_ZONE))),
  TABLE_SHAPE: Object.freeze(new Set(Object.values(TABLE_SHAPE))),
  SLOT_TYPE: Object.freeze(new Set(Object.values(SLOT_TYPE))),
  RELATION_TYPE: Object.freeze(new Set(Object.values(RELATION_TYPE))),
  FRIEND_PRIORITY: Object.freeze(new Set(Object.values(FRIEND_PRIORITY))),
  FAMILY_SIDE: Object.freeze(new Set(Object.values(FAMILY_SIDE))),
  VIP_TIER: Object.freeze(new Set(Object.values(VIP_TIER))),
  OPTIMIZATION_MODE: Object.freeze(new Set(Object.values(OPTIMIZATION_MODE))),
  JOB_STATUS: Object.freeze(new Set(Object.values(JOB_STATUS))),
  PLAN_STATUS: Object.freeze(new Set(Object.values(PLAN_STATUS))),
  TERMINATION_REASON: Object.freeze(new Set(Object.values(TERMINATION_REASON))),
  EVENT_STATUS: Object.freeze(new Set(Object.values(EVENT_STATUS))),
  IMPORT_STATUS: Object.freeze(new Set(Object.values(IMPORT_STATUS))),
  HISTORY_ACTION: Object.freeze(new Set(Object.values(HISTORY_ACTION))),
  ADJUSTMENT_TYPE: Object.freeze(new Set(Object.values(ADJUSTMENT_TYPE))),
  ID_PREFIX: Object.freeze(new Set(Object.values(ID_PREFIX))),
});
