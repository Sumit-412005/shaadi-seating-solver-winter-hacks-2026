import { ENTITY_TYPE, InternalInvariantError, parseRelationshipId } from '@shaadi/domain';

/**
 * Keys of the single-table design (`ARCHITECTURE.md` §5.1). This is the only module that builds them.
 *
 * @typedef {{ PK: string, SK: string }} TableKey
 */

/** Sort key of the event item itself. */
export const METADATA_SK = 'METADATA';

/** Name of the only global secondary index: an owner's events. */
export const GSI1 = 'GSI1';

/** Sort-key prefixes inside `PK = EVENT#<eventId>`, plus `ASSIGN#` inside `PK = PLAN#<planId>`. */
export const SK_PREFIX = Object.freeze({
  FAMILY: 'FAMILY#',
  GUEST: 'GUEST#',
  RELATIONSHIP: 'REL#',
  TABLE: 'TABLE#',
  PLAN: 'PLAN#',
  JOB: 'JOB#',
  IMPORT: 'IMPORT#',
  HISTORY: 'HISTORY#',
  ASSIGNMENT: 'ASSIGN#',
});

/** @param {string} eventId */
export const eventPk = (eventId) => `EVENT#${eventId}`;
/** @param {string} planId */
export const planPk = (planId) => `PLAN#${planId}`;
/** @param {string} ownerId */
export const ownerPk = (ownerId) => `OWNER#${ownerId}`;

/** @returns {TableKey} */
export const eventKey = (eventId) => ({ PK: eventPk(eventId), SK: METADATA_SK });
/** @returns {TableKey} */
export const familyKey = (eventId, familyId) => ({ PK: eventPk(eventId), SK: `${SK_PREFIX.FAMILY}${familyId}` });
/** @returns {TableKey} */
export const guestKey = (eventId, guestId) => ({ PK: eventPk(eventId), SK: `${SK_PREFIX.GUEST}${guestId}` });
/** @returns {TableKey} */
export const tableKey = (eventId, tableId) => ({ PK: eventPk(eventId), SK: `${SK_PREFIX.TABLE}${tableId}` });
/** @returns {TableKey} */
export const planKey = (eventId, planId) => ({ PK: eventPk(eventId), SK: `${SK_PREFIX.PLAN}${planId}` });
/** @returns {TableKey} */
export const jobKey = (eventId, jobId) => ({ PK: eventPk(eventId), SK: `${SK_PREFIX.JOB}${jobId}` });
/** @returns {TableKey} */
export const importKey = (eventId, importId) => ({ PK: eventPk(eventId), SK: `${SK_PREFIX.IMPORT}${importId}` });
/** @returns {TableKey} */
export const historyKey = (eventId, historyId) => ({ PK: eventPk(eventId), SK: `${SK_PREFIX.HISTORY}${historyId}` });
/** @returns {TableKey} */
export const assignmentKey = (planId, guestId) => ({ PK: planPk(planId), SK: `${SK_PREFIX.ASSIGNMENT}${guestId}` });

/**
 * `REL#<guestIdA>#<guestIdB>`, from the canonical relationship ID.
 * @param {string} eventId
 * @param {string} relationshipId
 * @returns {TableKey}
 */
export function relationshipKey(eventId, relationshipId) {
  const pair = parseRelationshipId(relationshipId);
  if (!pair) throw new InternalInvariantError('relationshipKey requires a canonical relationship ID.');
  return { PK: eventPk(eventId), SK: `${SK_PREFIX.RELATIONSHIP}${pair.guestIdA}#${pair.guestIdB}` };
}

/** Sort key of an event in `GSI1`: chronological, and unique because it ends with the event ID. */
export const ownerEventSk = (createdAt, eventId) => `EVENT#${createdAt}#${eventId}`;

/**
 * Build the stored item. Key attributes always win over entity attributes.
 * @param {string} entityType  An `ENTITY_TYPE` value, or `'SEAT_ASSIGNMENT'`.
 * @param {TableKey} key
 * @param {object} entity
 * @param {{ GSI1PK?: string, GSI1SK?: string }} [indexKeys]
 * @returns {object}
 */
export function toItem(entityType, key, entity, indexKeys = {}) {
  return { ...entity, entityType, ...indexKeys, ...key };
}

/**
 * Remove the storage attributes of an item again.
 * @param {object|null|undefined} item
 * @returns {object|null}
 */
export function fromItem(item) {
  if (!item) return null;
  const { PK: _pk, SK: _sk, GSI1PK: _gsi1pk, GSI1SK: _gsi1sk, entityType: _entityType, ...entity } = item;
  return entity;
}

/**
 * The event item carries the `GSI1` keys that list it under its owner.
 * @param {import('@shaadi/domain').WeddingEvent} event
 * @returns {object}
 */
export function eventItem(event) {
  return toItem(ENTITY_TYPE.EVENT, eventKey(event.id), event, {
    GSI1PK: ownerPk(event.ownerId),
    GSI1SK: ownerEventSk(event.createdAt, event.id),
  });
}
