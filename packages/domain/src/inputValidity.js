import {
  DOMAIN_LIMITS,
  ENUM_VALUE_SETS,
  ID_PREFIX,
  INPUT_VALIDITY_RULE_ID,
  RELATION_TYPE,
  RSVP_STATUS,
  SOFT_PREFERENCE_ID,
} from './enums.js';
import { isValidEntityId } from './ids.js';

/**
 * @typedef {Object} ValidationIssue
 * @property {string} ruleId
 * @property {string} code
 * @property {string} message
 * @property {string} [entityType]
 * @property {string} [entityId]
 * @property {string} [field]
 */

/**
 * @typedef {Object} InputValidationResult
 * @property {boolean} valid
 * @property {Array<ValidationIssue>} errors
 * @property {Array<ValidationIssue>} warnings
 */

/**
 * @param {string} ruleId
 * @param {string} code
 * @param {string} message
 * @param {{ entityType?: string, entityId?: string, field?: string }} [meta]
 * @returns {ValidationIssue}
 */
function issue(ruleId, code, message, meta = {}) {
  return {
    ruleId,
    code,
    message,
    ...(meta.entityType ? { entityType: meta.entityType } : {}),
    ...(meta.entityId ? { entityId: meta.entityId } : {}),
    ...(meta.field ? { field: meta.field } : {}),
  };
}

/** A character that can be seen: no space, no control character, none without a width, no empty Braille cell. */
const VISIBLE_CHARACTER = /[^\p{Z}\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}\u2800]/u;

/** Valid Unicode of a bounded length. JSON can also contain one half of a character that needs two code units. */
const isBoundedString = (value, maxLength) => typeof value === 'string' && value.length <= maxLength && value.isWellFormed();

/**
 * Check a required length-bounded string, which needs something to see.
 * @param {unknown} value
 * @param {number} maxLength
 * @returns {boolean}
 */
export function isNonEmptyBoundedString(value, maxLength) {
  return isBoundedString(value, maxLength) && VISIBLE_CHARACTER.test(value);
}

/**
 * Check an optional string (either null/undefined or length-bounded string).
 * @param {unknown} value
 * @param {number} maxLength
 * @returns {boolean}
 */
export function isOptionalBoundedString(value, maxLength) {
  return value === null || value === undefined || isBoundedString(value, maxLength);
}

/** A refused value, for a message. Objects from JSON can have a `toString` that is no function, so it is not called. */
const textOf = (value) => (typeof value === 'object' && value !== null ? Object.prototype.toString.call(value) : String(value));

/**
 * Validate a Table entity against `IV-01` and `IV-03`.
 * @param {object} table
 * @param {{ eventId?: string }} [context]
 * @returns {InputValidationResult}
 */
export function validateTableInput(table, { eventId } = {}) {
  const errors = [];
  if (!table || typeof table !== 'object') {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_ENTITY', 'Table must be an object.', { entityType: 'TABLE' }));
    return { valid: false, errors, warnings: [] };
  }

  const entityId = typeof table.id === 'string' ? table.id : undefined;
  const meta = { entityType: 'TABLE', entityId };

  if (table.id !== undefined && !isValidEntityId(table.id, ID_PREFIX.TABLE)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_ID', 'Table id must be a valid tbl_ identifier.', { ...meta, field: 'id' }));
  }
  if (eventId !== undefined && table.eventId !== eventId) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'EVENT_MISMATCH', 'Table eventId does not match snapshot event.', { ...meta, field: 'eventId' }));
  }
  if (!isNonEmptyBoundedString(table.label, DOMAIN_LIMITS.MAX_LABEL_LENGTH)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_STRING', `Table label must be a text with visible characters (<= ${DOMAIN_LIMITS.MAX_LABEL_LENGTH} chars).`, { ...meta, field: 'label' }));
  }
  if (!isOptionalBoundedString(table.externalId, DOMAIN_LIMITS.MAX_EXTERNAL_ID_LENGTH)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_STRING', 'Table externalId exceeds maximum length or is not a valid text.', { ...meta, field: 'externalId' }));
  }
  if (!ENUM_VALUE_SETS.TABLE_ZONE.has(table.zone)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_ENUM', `Invalid table zone "${textOf(table.zone)}".`, { ...meta, field: 'zone' }));
  }
  if (table.shape !== undefined && !ENUM_VALUE_SETS.TABLE_SHAPE.has(table.shape)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_ENUM', `Invalid table shape "${textOf(table.shape)}".`, { ...meta, field: 'shape' }));
  }

  // IV-01: capacity in [1, 30] integer; wheelchairSlots integer in [0, capacity]
  const capValid =
    Number.isInteger(table.capacity) &&
    table.capacity >= DOMAIN_LIMITS.TABLE_MIN_CAPACITY &&
    table.capacity <= DOMAIN_LIMITS.TABLE_MAX_CAPACITY;
  if (!capValid) {
    errors.push(
      issue(
        INPUT_VALIDITY_RULE_ID.IV_01,
        'INVALID_TABLE_CAPACITY',
        `Table capacity must be an integer between ${DOMAIN_LIMITS.TABLE_MIN_CAPACITY} and ${DOMAIN_LIMITS.TABLE_MAX_CAPACITY}.`,
        { ...meta, field: 'capacity' },
      ),
    );
  }

  const wcValid =
    Number.isInteger(table.wheelchairSlots) &&
    table.wheelchairSlots >= 0 &&
    (!capValid || table.wheelchairSlots <= table.capacity);
  if (!wcValid) {
    errors.push(
      issue(
        INPUT_VALIDITY_RULE_ID.IV_01,
        'INVALID_WHEELCHAIR_SLOTS',
        'Table wheelchairSlots must be an integer between 0 and capacity.',
        { ...meta, field: 'wheelchairSlots' },
      ),
    );
  }

  if (table.positionX !== undefined && table.positionX !== null && !Number.isFinite(table.positionX)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_NUMBER', 'Table positionX must be finite or null.', { ...meta, field: 'positionX' }));
  }
  if (table.positionY !== undefined && table.positionY !== null && !Number.isFinite(table.positionY)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_NUMBER', 'Table positionY must be finite or null.', { ...meta, field: 'positionY' }));
  }

  return { valid: errors.length === 0, errors, warnings: [] };
}

/**
 * Validate a Family entity against `IV-03`.
 * @param {object} family
 * @param {{ eventId?: string }} [context]
 * @returns {InputValidationResult}
 */
export function validateFamilyInput(family, { eventId } = {}) {
  const errors = [];
  if (!family || typeof family !== 'object') {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_ENTITY', 'Family must be an object.', { entityType: 'FAMILY' }));
    return { valid: false, errors, warnings: [] };
  }

  const entityId = typeof family.id === 'string' ? family.id : undefined;
  const meta = { entityType: 'FAMILY', entityId };

  if (family.id !== undefined && !isValidEntityId(family.id, ID_PREFIX.FAMILY)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_ID', 'Family id must be a valid fam_ identifier.', { ...meta, field: 'id' }));
  }
  if (eventId !== undefined && family.eventId !== eventId) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'EVENT_MISMATCH', 'Family eventId does not match snapshot event.', { ...meta, field: 'eventId' }));
  }
  if (!isNonEmptyBoundedString(family.name, DOMAIN_LIMITS.MAX_NAME_LENGTH)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_STRING', `Family name must be a text with visible characters (<= ${DOMAIN_LIMITS.MAX_NAME_LENGTH} chars).`, { ...meta, field: 'name' }));
  }
  if (family.side !== undefined && !ENUM_VALUE_SETS.FAMILY_SIDE.has(family.side)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_ENUM', `Invalid family side "${textOf(family.side)}".`, { ...meta, field: 'side' }));
  }
  if (!isOptionalBoundedString(family.colorTag, DOMAIN_LIMITS.MAX_COLOR_TAG_LENGTH)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_STRING', 'Family colorTag exceeds maximum length or is not a valid text.', { ...meta, field: 'colorTag' }));
  }
  if (!isOptionalBoundedString(family.externalId, DOMAIN_LIMITS.MAX_EXTERNAL_ID_LENGTH)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_STRING', 'Family externalId exceeds maximum length or is not a valid text.', { ...meta, field: 'externalId' }));
  }

  return { valid: errors.length === 0, errors, warnings: [] };
}

/**
 * Validate a Guest entity against `IV-03` and `IV-04`.
 * @param {object} guest
 * @param {{ eventId?: string, familyIds?: Set<string> }} [context]
 * @returns {InputValidationResult}
 */
export function validateGuestInput(guest, { eventId, familyIds } = {}) {
  const errors = [];
  if (!guest || typeof guest !== 'object') {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_ENTITY', 'Guest must be an object.', { entityType: 'GUEST' }));
    return { valid: false, errors, warnings: [] };
  }

  const entityId = typeof guest.id === 'string' ? guest.id : undefined;
  const meta = { entityType: 'GUEST', entityId };

  if (guest.id !== undefined && !isValidEntityId(guest.id, ID_PREFIX.GUEST)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_ID', 'Guest id must be a valid gst_ identifier.', { ...meta, field: 'id' }));
  }
  if (eventId !== undefined && guest.eventId !== eventId) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'EVENT_MISMATCH', 'Guest eventId does not match snapshot event.', { ...meta, field: 'eventId' }));
  }
  if (!isNonEmptyBoundedString(guest.firstName, DOMAIN_LIMITS.MAX_NAME_LENGTH)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_STRING', `Guest firstName must be a text with visible characters (<= ${DOMAIN_LIMITS.MAX_NAME_LENGTH} chars).`, { ...meta, field: 'firstName' }));
  }
  if (!isOptionalBoundedString(guest.lastName, DOMAIN_LIMITS.MAX_NAME_LENGTH)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_STRING', 'Guest lastName exceeds maximum length or is not a valid text.', { ...meta, field: 'lastName' }));
  }
  if (!ENUM_VALUE_SETS.RSVP_STATUS.has(guest.rsvpStatus)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_ENUM', `Invalid guest rsvpStatus "${textOf(guest.rsvpStatus)}".`, { ...meta, field: 'rsvpStatus' }));
  }
  if (typeof guest.requiresWheelchair !== 'boolean') {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_BOOLEAN', 'Guest requiresWheelchair must be a boolean.', { ...meta, field: 'requiresWheelchair' }));
  }
  if (typeof guest.requiresWarmSeating !== 'boolean') {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_BOOLEAN', 'Guest requiresWarmSeating must be a boolean.', { ...meta, field: 'requiresWarmSeating' }));
  }
  if (
    guest.preferredZone !== undefined &&
    guest.preferredZone !== null &&
    !ENUM_VALUE_SETS.TABLE_ZONE.has(guest.preferredZone)
  ) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_ENUM', `Invalid guest preferredZone "${textOf(guest.preferredZone)}".`, { ...meta, field: 'preferredZone' }));
  }
  if (guest.vipTier !== undefined && !ENUM_VALUE_SETS.VIP_TIER.has(guest.vipTier)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_ENUM', `Invalid guest vipTier "${textOf(guest.vipTier)}".`, { ...meta, field: 'vipTier' }));
  }
  if (!isOptionalBoundedString(guest.dietaryNotes, DOMAIN_LIMITS.MAX_NOTES_LENGTH)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_STRING', 'Guest dietaryNotes exceeds maximum length or is not a valid text.', { ...meta, field: 'dietaryNotes' }));
  }
  if (!isOptionalBoundedString(guest.externalId, DOMAIN_LIMITS.MAX_EXTERNAL_ID_LENGTH)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_STRING', 'Guest externalId exceeds maximum length or is not a valid text.', { ...meta, field: 'externalId' }));
  }

  // IV-04: familyId when set references an existing family of the same event
  if (guest.familyId !== null && guest.familyId !== undefined) {
    if (!isValidEntityId(guest.familyId, ID_PREFIX.FAMILY)) {
      errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_04, 'INVALID_FAMILY_REFERENCE', 'Guest familyId must be a valid fam_ identifier or null.', { ...meta, field: 'familyId' }));
    } else if (familyIds && !familyIds.has(guest.familyId)) {
      errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_04, 'UNKNOWN_FAMILY_REFERENCE', `Guest references unknown familyId "${guest.familyId}".`, { ...meta, field: 'familyId' }));
    }
  }

  return { valid: errors.length === 0, errors, warnings: [] };
}

/**
 * Validate a Relationship entity against `IV-02` and `IV-03`.
 * @param {object} rel
 * @param {{ eventId?: string, guestIds?: Set<string>, seenPairs?: Set<string> }} [context]
 * @returns {InputValidationResult}
 */
export function validateRelationshipInput(rel, { eventId, guestIds, seenPairs } = {}) {
  const errors = [];
  if (!rel || typeof rel !== 'object') {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_ENTITY', 'Relationship must be an object.', { entityType: 'RELATIONSHIP' }));
    return { valid: false, errors, warnings: [] };
  }

  const entityId = typeof rel.id === 'string' ? rel.id : undefined;
  const meta = { entityType: 'RELATIONSHIP', entityId };

  if (rel.id !== undefined && !isValidEntityId(rel.id, ID_PREFIX.RELATIONSHIP)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_ID', 'Relationship id must be a valid rel_<gstA>__<gstB> identifier.', { ...meta, field: 'id' }));
  }
  if (eventId !== undefined && rel.eventId !== eventId) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_02, 'EVENT_MISMATCH', 'Relationship eventId does not match snapshot event.', { ...meta, field: 'eventId' }));
  }

  const validA = isValidEntityId(rel.guestIdA, ID_PREFIX.GUEST);
  const validB = isValidEntityId(rel.guestIdB, ID_PREFIX.GUEST);
  if (!validA || !validB) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_02, 'INVALID_GUEST_REFERENCE', 'Relationship guestIdA and guestIdB must be valid gst_ identifiers.', meta));
  } else {
    if (rel.guestIdA === rel.guestIdB) {
      errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_02, 'SELF_RELATIONSHIP', 'Relationship cannot connect a guest to themselves.', meta));
    }
    if (guestIds) {
      if (!guestIds.has(rel.guestIdA)) {
        errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_02, 'UNKNOWN_GUEST_REFERENCE', `Relationship references unknown guest "${rel.guestIdA}".`, { ...meta, field: 'guestIdA' }));
      }
      if (!guestIds.has(rel.guestIdB)) {
        errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_02, 'UNKNOWN_GUEST_REFERENCE', `Relationship references unknown guest "${rel.guestIdB}".`, { ...meta, field: 'guestIdB' }));
      }
    }
    if (seenPairs && rel.guestIdA !== rel.guestIdB) {
      const pairKey =
        rel.guestIdA < rel.guestIdB
          ? `${rel.guestIdA}__${rel.guestIdB}`
          : `${rel.guestIdB}__${rel.guestIdA}`;
      if (seenPairs.has(pairKey)) {
        errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_02, 'DUPLICATE_RELATIONSHIP_PAIR', `More than one relationship exists for pair (${pairKey}).`, meta));
      } else {
        seenPairs.add(pairKey);
      }
    }
  }

  if (!ENUM_VALUE_SETS.RELATION_TYPE.has(rel.type)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_ENUM', `Invalid relationship type "${textOf(rel.type)}".`, { ...meta, field: 'type' }));
  } else if (rel.type === RELATION_TYPE.CONFLICT) {
    if (rel.priority !== null && rel.priority !== undefined) {
      errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_02, 'INVALID_CONFLICT_PRIORITY', 'CONFLICT relationship must have priority = null.', { ...meta, field: 'priority' }));
    }
  } else if (rel.type === RELATION_TYPE.FRIEND) {
    if (!ENUM_VALUE_SETS.FRIEND_PRIORITY.has(rel.priority)) {
      errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_02, 'INVALID_FRIEND_PRIORITY', 'FRIEND relationship priority must be 1, 2, or 3.', { ...meta, field: 'priority' }));
    }
  }

  if (!isOptionalBoundedString(rel.notes, DOMAIN_LIMITS.MAX_NOTES_LENGTH)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_STRING', 'Relationship notes exceeds maximum length or is not a valid text.', { ...meta, field: 'notes' }));
  }

  return { valid: errors.length === 0, errors, warnings: [] };
}

/**
 * Check baseline locked assignments (`IV-05`): invalid locks emit warnings (unlock-with-warning),
 * never validation errors.
 * @param {Array<import('./models/seatAssignment.js').SeatAssignment>} assignments
 * @param {{ guestsById: Map<string, object>, tablesById: Map<string, object> }} context
 * @returns {Array<ValidationIssue>}
 */
export function validateLockedAssignments(assignments = [], { guestsById, tablesById }) {
  const warnings = [];
  if (!Array.isArray(assignments)) {
    return warnings;
  }

  const seenSlots = new Set();

  for (const assignment of assignments) {
    if (!assignment || !assignment.isLocked) {
      continue;
    }

    const guest = guestsById.get(assignment.guestId);
    const table = tablesById.get(assignment.tableId);

    if (!guest) {
      warnings.push(
        issue(
          INPUT_VALIDITY_RULE_ID.IV_05,
          'LOCKED_UNKNOWN_GUEST',
          `Locked assignment references missing guest "${assignment.guestId}" and will be unlocked.`,
          { entityType: 'SEAT_ASSIGNMENT', entityId: assignment.guestId },
        ),
      );
      continue;
    }

    if (guest.rsvpStatus !== RSVP_STATUS.CONFIRMED) {
      warnings.push(
        issue(
          INPUT_VALIDITY_RULE_ID.IV_05,
          'LOCKED_NON_CONFIRMED_GUEST',
          `Locked guest "${guest.id}" has status ${guest.rsvpStatus} and will be unlocked.`,
          { entityType: 'SEAT_ASSIGNMENT', entityId: guest.id },
        ),
      );
      continue;
    }

    if (!table) {
      warnings.push(
        issue(
          INPUT_VALIDITY_RULE_ID.IV_05,
          'LOCKED_UNKNOWN_TABLE',
          `Locked assignment for guest "${guest.id}" references missing table "${assignment.tableId}" and will be unlocked.`,
          { entityType: 'SEAT_ASSIGNMENT', entityId: guest.id },
        ),
      );
      continue;
    }

    if (
      !Number.isInteger(assignment.seatNumber) ||
      assignment.seatNumber < 1 ||
      assignment.seatNumber > table.capacity
    ) {
      warnings.push(
        issue(
          INPUT_VALIDITY_RULE_ID.IV_05,
          'LOCKED_INVALID_SEAT_NUMBER',
          `Locked seat ${assignment.seatNumber} for guest "${guest.id}" is outside capacity 1..${table.capacity} on table "${table.id}" and will be unlocked.`,
          { entityType: 'SEAT_ASSIGNMENT', entityId: guest.id },
        ),
      );
      continue;
    }

    const slotKey = `${table.id}#${assignment.seatNumber}`;
    if (seenSlots.has(slotKey)) {
      warnings.push(
        issue(
          INPUT_VALIDITY_RULE_ID.IV_05,
          'LOCKED_DUPLICATE_SEAT_SLOT',
          `Multiple locked assignments target ${table.id} seat ${assignment.seatNumber}; conflicting lock for "${guest.id}" will be unlocked.`,
          { entityType: 'SEAT_ASSIGNMENT', entityId: guest.id },
        ),
      );
      continue;
    }
    seenSlots.add(slotKey);
  }

  return warnings;
}

/**
 * Validate user-supplied soft preference weights (`SP-01`..`SP-05`, integers 0..100).
 * @param {Record<string, number>} weights
 * @returns {InputValidationResult}
 */
export function validateWeights(weights) {
  const errors = [];
  if (!weights || typeof weights !== 'object' || Array.isArray(weights)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_WEIGHTS', 'Weights must be an object.'));
    return { valid: false, errors, warnings: [] };
  }
  const allowedKeys = new Set(Object.values(SOFT_PREFERENCE_ID));
  for (const [key, value] of Object.entries(weights)) {
    if (!allowedKeys.has(key)) {
      errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'UNKNOWN_WEIGHT_KEY', `Unknown preference weight key "${key}".`, { field: key }));
      continue;
    }
    if (!Number.isInteger(value) || value < DOMAIN_LIMITS.MIN_WEIGHT || value > DOMAIN_LIMITS.MAX_WEIGHT) {
      errors.push(
        issue(
          INPUT_VALIDITY_RULE_ID.IV_03,
          'INVALID_WEIGHT_VALUE',
          `Weight "${key}" must be an integer between ${DOMAIN_LIMITS.MIN_WEIGHT} and ${DOMAIN_LIMITS.MAX_WEIGHT}.`,
          { field: key },
        ),
      );
    }
  }
  return { valid: errors.length === 0, errors, warnings: [] };
}

/**
 * Validate an atomic batch RSVP update payload (`FR-16`, <= 50 unique guests).
 * @param {Array<{ guestId: string, rsvpStatus: string, version: number }>} updates
 * @returns {InputValidationResult}
 */
export function validateBatchRsvpUpdates(updates) {
  const errors = [];
  if (!Array.isArray(updates) || updates.length === 0) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'EMPTY_BATCH_RSVP', 'Batch RSVP updates must be a non-empty array.'));
    return { valid: false, errors, warnings: [] };
  }
  if (updates.length > DOMAIN_LIMITS.MAX_BATCH_RSVP_UPDATES) {
    errors.push(
      issue(
        INPUT_VALIDITY_RULE_ID.IV_06,
        'BATCH_RSVP_LIMIT_EXCEEDED',
        `Batch RSVP updates cannot exceed ${DOMAIN_LIMITS.MAX_BATCH_RSVP_UPDATES} guests.`,
      ),
    );
  }

  const seenGuestIds = new Set();
  for (let i = 0; i < updates.length; i++) {
    const item = updates[i];
    if (!item || typeof item !== 'object') {
      errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_ENTITY', `RSVP update at index ${i} must be an object.`));
      continue;
    }
    const entityId = typeof item.guestId === 'string' ? item.guestId : undefined;
    if (!isValidEntityId(item.guestId, ID_PREFIX.GUEST)) {
      errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_ID', `RSVP update at index ${i} has invalid guestId.`, { entityId, field: 'guestId' }));
    } else if (seenGuestIds.has(item.guestId)) {
      errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'DUPLICATE_GUEST_ID', `Duplicate guestId "${item.guestId}" in batch RSVP update.`, { entityId, field: 'guestId' }));
    } else {
      seenGuestIds.add(item.guestId);
    }

    if (!ENUM_VALUE_SETS.RSVP_STATUS.has(item.rsvpStatus)) {
      errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_ENUM', `Invalid rsvpStatus "${textOf(item.rsvpStatus)}" for guest "${textOf(item.guestId)}".`, { entityId, field: 'rsvpStatus' }));
    }
    if (!Number.isInteger(item.version) || item.version < 1) {
      errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_VERSION', `RSVP update for guest "${textOf(item.guestId)}" requires positive integer version.`, { entityId, field: 'version' }));
    }
  }

  return { valid: errors.length === 0, errors, warnings: [] };
}

/**
 * Validate a complete event snapshot against `IV-01`..`IV-06`.
 * @param {{
 *   event: import('./models/weddingEvent.js').WeddingEvent,
 *   families?: Array<import('./models/family.js').Family>,
 *   guests?: Array<import('./models/guest.js').Guest>,
 *   tables?: Array<import('./models/table.js').Table>,
 *   relationships?: Array<import('./models/relationship.js').Relationship>,
 *   baselineAssignments?: Array<import('./models/seatAssignment.js').SeatAssignment>
 * }} snapshot
 * @returns {InputValidationResult}
 */
export function validateEventSnapshot(snapshot) {
  const errors = [];
  const warnings = [];

  if (!snapshot || typeof snapshot !== 'object') {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_SNAPSHOT', 'Snapshot must be an object.'));
    return { valid: false, errors, warnings };
  }

  const event = snapshot.event;
  if (!event || typeof event !== 'object' || !isValidEntityId(event.id, ID_PREFIX.EVENT)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_EVENT', 'Snapshot requires a valid event object with an evt_ id.', { entityType: 'EVENT', entityId: event?.id }));
    return { valid: false, errors, warnings };
  }

  if (!isNonEmptyBoundedString(event.name, DOMAIN_LIMITS.MAX_NAME_LENGTH)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_STRING', 'Event name must be a text with visible characters.', { entityType: 'EVENT', entityId: event.id, field: 'name' }));
  }
  if (event.status !== undefined && !ENUM_VALUE_SETS.EVENT_STATUS.has(event.status)) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'INVALID_ENUM', `Invalid event status "${textOf(event.status)}".`, { entityType: 'EVENT', entityId: event.id, field: 'status' }));
  }

  const families = Array.isArray(snapshot.families) ? snapshot.families : null;
  const guests = Array.isArray(snapshot.guests) ? snapshot.guests : null;
  const tables = Array.isArray(snapshot.tables) ? snapshot.tables : null;
  const relationships = Array.isArray(snapshot.relationships) ? snapshot.relationships : null;

  if (!families || !guests || !tables || !relationships) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'MISSING_COLLECTION', 'Snapshot must include arrays for families, guests, tables, and relationships.'));
    return { valid: false, errors, warnings };
  }

  // IV-06: Per-event safety bounds
  if (guests.length > DOMAIN_LIMITS.MAX_GUESTS_PER_EVENT) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_06, 'MAX_GUESTS_EXCEEDED', `Event exceeds max ${DOMAIN_LIMITS.MAX_GUESTS_PER_EVENT} guests (got ${guests.length}).`));
  }
  if (tables.length > DOMAIN_LIMITS.MAX_TABLES_PER_EVENT) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_06, 'MAX_TABLES_EXCEEDED', `Event exceeds max ${DOMAIN_LIMITS.MAX_TABLES_PER_EVENT} tables (got ${tables.length}).`));
  }
  if (relationships.length > DOMAIN_LIMITS.MAX_RELATIONSHIPS_PER_EVENT) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_06, 'MAX_RELATIONSHIPS_EXCEEDED', `Event exceeds max ${DOMAIN_LIMITS.MAX_RELATIONSHIPS_PER_EVENT} relationships (got ${relationships.length}).`));
  }
  if (families.length > DOMAIN_LIMITS.MAX_FAMILIES_PER_EVENT) {
    errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_06, 'MAX_FAMILIES_EXCEEDED', `Event exceeds max ${DOMAIN_LIMITS.MAX_FAMILIES_PER_EVENT} families (got ${families.length}).`));
  }

  const familyIds = new Set();
  for (const family of families) {
    const res = validateFamilyInput(family, { eventId: event.id });
    errors.push(...res.errors);
    if (family && typeof family.id === 'string') {
      if (familyIds.has(family.id)) {
        errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'DUPLICATE_ENTITY_ID', `Duplicate family id "${family.id}".`, { entityType: 'FAMILY', entityId: family.id }));
      } else {
        familyIds.add(family.id);
      }
    }
  }

  const tablesById = new Map();
  for (const table of tables) {
    const res = validateTableInput(table, { eventId: event.id });
    errors.push(...res.errors);
    if (table && typeof table.id === 'string') {
      if (tablesById.has(table.id)) {
        errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'DUPLICATE_ENTITY_ID', `Duplicate table id "${table.id}".`, { entityType: 'TABLE', entityId: table.id }));
      } else {
        tablesById.set(table.id, table);
      }
    }
  }

  const guestsById = new Map();
  const guestIds = new Set();
  for (const guest of guests) {
    const res = validateGuestInput(guest, { eventId: event.id, familyIds });
    errors.push(...res.errors);
    if (guest && typeof guest.id === 'string') {
      if (guestsById.has(guest.id)) {
        errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_03, 'DUPLICATE_ENTITY_ID', `Duplicate guest id "${guest.id}".`, { entityType: 'GUEST', entityId: guest.id }));
      } else {
        guestsById.set(guest.id, guest);
        guestIds.add(guest.id);
      }
    }
  }

  const relIds = new Set();
  const seenPairs = new Set();
  for (const rel of relationships) {
    const res = validateRelationshipInput(rel, { eventId: event.id, guestIds, seenPairs });
    errors.push(...res.errors);
    if (rel && typeof rel.id === 'string') {
      if (relIds.has(rel.id)) {
        errors.push(issue(INPUT_VALIDITY_RULE_ID.IV_02, 'DUPLICATE_ENTITY_ID', `Duplicate relationship id "${rel.id}".`, { entityType: 'RELATIONSHIP', entityId: rel.id }));
      } else {
        relIds.add(rel.id);
      }
    }
  }

  if (snapshot.baselineAssignments !== undefined) {
    warnings.push(...validateLockedAssignments(snapshot.baselineAssignments, { guestsById, tablesById }));
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}
