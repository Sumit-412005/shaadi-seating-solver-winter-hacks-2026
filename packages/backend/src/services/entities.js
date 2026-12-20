import { ConflictError, ENTITY_TYPE, IMPORT_ENTITY_PREFIX, InputValidationError, NotFoundError, generateImportId } from '@shaadi/domain';
import { assertNoIssues, pick, unknownFieldIssues, versionIssues } from '../validation/fields.js';

/** @typedef {import('../validation/entityKinds.js').EntityKind} EntityKind */

/** Records that are not seating entities: enough of a kind for `requireEntity` and `assertCurrentVersion`. */
export const EVENT_KIND = Object.freeze({ type: ENTITY_TYPE.EVENT, label: 'Event' });
export const PLAN_KIND = Object.freeze({ type: ENTITY_TYPE.PLAN, label: 'Seating plan' });
export const JOB_KIND = Object.freeze({ type: ENTITY_TYPE.JOB, label: 'Optimization job' });
export const IMPORT_KIND = Object.freeze({ type: ENTITY_TYPE.IMPORT, label: 'Import' });

/** @param {{ type: string, label: string }} kind @param {string|null} id */
export const entityNotFound = (kind, id) => new NotFoundError(`${kind.label} not found.`, { entityType: kind.type, entityId: id });

/**
 * @param {{ type: string, label: string }} kind
 * @param {{ get: (eventId: string, id: string) => Promise<object|null> }} repository
 */
export async function requireEntity(kind, repository, eventId, id) {
  const entity = await repository.get(eventId, id);
  if (!entity) throw entityNotFound(kind, id);
  return entity;
}

/** `IV-06`. Two requests at the same moment can exceed the limit by one; a job reports that as `INVALID_INPUT`. */
export async function assertBelowLimit(kind, repository, eventId) {
  const { max, code } = kind.limit;
  if ((await repository.count(eventId)) >= max) {
    throw new InputValidationError(`The event already has ${max} records of this type, which is the maximum.`, { ruleId: 'IV-06', code, entityType: kind.type });
  }
}

/**
 * Build a family, guest or table from client input. The domain factories replace wrong types with
 * defaults, so the validator sees the values as the client sent them, on top of the defaults.
 *
 * An `externalId` gives the entity the ID that an import of the same row would give it, so a later import
 * recognizes it (`ADR-011`).
 *
 * @param {EntityKind} kind
 * @param {object} input
 * @param {{ eventId: string, now: string, newId: (prefix: string) => string, defaults?: object }} options
 */
export function newEntity(kind, input, { eventId, now, newId, defaults = {} }) {
  const fields = [...kind.fields, 'externalId'];
  const values = pick(input, fields);
  const draft = kind.create({ ...defaults, ...values, eventId, createdAt: now });
  assertNoIssues(`The ${kind.label.toLowerCase()} is not valid.`, [
    ...unknownFieldIssues(input, fields),
    ...kind.validate({ ...draft, ...values, id: undefined }, { eventId }).errors,
  ]);
  const externalId = draft.externalId?.trim() || null;
  return { ...draft, externalId, id: externalId ? generateImportId(eventId, kind.type, externalId) : newId(IMPORT_ENTITY_PREFIX[kind.type]) };
}

/**
 * Check a partial update against the stored entity.
 * @param {EntityKind} kind
 * @param {object} current
 * @param {object} input  Changed fields and the `version` that the client has read.
 * @returns {object} The fields whose values really change; empty when nothing does.
 */
export function entityChanges(kind, current, input) {
  const values = pick(input, kind.fields);
  const next = kind.create({ ...current, ...values });
  assertNoIssues(`The change of the ${kind.label.toLowerCase()} is not valid.`, [
    ...unknownFieldIssues(input, [...kind.fields, 'version']),
    ...versionIssues(input.version),
    ...kind.validate({ ...next, ...values }).errors,
  ]);
  assertCurrentVersion(kind, current, input.version);
  return Object.fromEntries(kind.fields.filter((field) => next[field] !== current[field]).map((field) => [field, next[field]]));
}

/**
 * The client must have seen the state that it changes (`ARCHITECTURE.md` §5.3).
 * @param {{ type: string, label: string }} kind
 * @param {{ id: string, version: number }} current
 * @param {number} version
 */
export function assertCurrentVersion(kind, current, version) {
  if (current.version !== version) {
    throw new ConflictError(`${kind.label} was changed in the meantime. Reload it and try again.`, {
      details: { entityType: kind.type, entityId: current.id, currentVersion: current.version },
    });
  }
}

/** Case-insensitive text filter over some fields of an entity. */
export const matchesText = (text, ...values) => values.join(' ').toLowerCase().includes(text.trim().toLowerCase());
