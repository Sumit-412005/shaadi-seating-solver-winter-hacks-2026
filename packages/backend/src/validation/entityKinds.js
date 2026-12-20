import {
  DOMAIN_LIMITS,
  ENTITY_TYPE,
  createFamily,
  createGuest,
  createRelationship,
  createTable,
  validateFamilyInput,
  validateGuestInput,
  validateRelationshipInput,
  validateTableInput,
} from '@shaadi/domain';

/**
 * What the API needs to know about each type of seating entity. The rules themselves stay in
 * `@shaadi/domain`.
 *
 * @typedef {Object} EntityKind
 * @property {string} type    `ENTITY_TYPE` value.
 * @property {string} label
 * @property {Array<string>} fields  Fields that a client can set and change.
 * @property {(input: object) => object} create    Domain factory.
 * @property {(entity: object, context?: object) => { errors: Array<object> }} validate  Domain validator.
 * @property {{ max: number, code: string }} limit  Records per event (`IV-06`).
 */

/** @type {EntityKind} */
export const FAMILY_KIND = Object.freeze({
  type: ENTITY_TYPE.FAMILY,
  label: 'Family',
  fields: ['name', 'side', 'colorTag'],
  create: createFamily,
  validate: validateFamilyInput,
  limit: { max: DOMAIN_LIMITS.MAX_FAMILIES_PER_EVENT, code: 'MAX_FAMILIES_EXCEEDED' },
});

/** @type {EntityKind} */
export const GUEST_KIND = Object.freeze({
  type: ENTITY_TYPE.GUEST,
  label: 'Guest',
  fields: ['firstName', 'lastName', 'familyId', 'rsvpStatus', 'requiresWheelchair', 'requiresWarmSeating', 'preferredZone', 'vipTier', 'dietaryNotes'],
  create: createGuest,
  validate: validateGuestInput,
  limit: { max: DOMAIN_LIMITS.MAX_GUESTS_PER_EVENT, code: 'MAX_GUESTS_EXCEEDED' },
});

/**
 * The guest pair is the identity of a relationship, so it is not among the fields that can change.
 * @type {EntityKind}
 */
export const RELATIONSHIP_KIND = Object.freeze({
  type: ENTITY_TYPE.RELATIONSHIP,
  label: 'Relationship',
  fields: ['type', 'priority', 'notes'],
  create: createRelationship,
  validate: validateRelationshipInput,
  limit: { max: DOMAIN_LIMITS.MAX_RELATIONSHIPS_PER_EVENT, code: 'MAX_RELATIONSHIPS_EXCEEDED' },
});

/** @type {EntityKind} */
export const TABLE_KIND = Object.freeze({
  type: ENTITY_TYPE.TABLE,
  label: 'Table',
  fields: ['label', 'capacity', 'wheelchairSlots', 'zone', 'shape', 'positionX', 'positionY'],
  create: createTable,
  validate: validateTableInput,
  limit: { max: DOMAIN_LIMITS.MAX_TABLES_PER_EVENT, code: 'MAX_TABLES_EXCEEDED' },
});
