import { createHash } from 'node:crypto';
import {
  DOMAIN_LIMITS,
  ENTITY_TYPE,
  FRIEND_PRIORITY,
  ID_PREFIX,
  InputValidationError,
  RELATION_TYPE,
  generateImportId,
  isNonEmptyBoundedString,
  isValidEntityId,
} from '@shaadi/domain';
import { MAX_LISTED_ROWS } from '../config.js';
import { FAMILY_KIND, GUEST_KIND, RELATIONSHIP_KIND, TABLE_KIND } from './entityKinds.js';
import { isObject, pick, unknownFieldIssues } from './fields.js';

const guestFields = GUEST_KIND.fields.filter((field) => field !== 'familyId');

/**
 * The sections of an import document, in the order in which their rows are written: no row comes before
 * the rows it refers to. Rows refer to each other by `externalId`.
 */
export const IMPORT_SECTIONS = Object.freeze({
  families: { kind: FAMILY_KIND, max: DOMAIN_LIMITS.MAX_IMPORT_FAMILIES, fields: ['externalId', ...FAMILY_KIND.fields] },
  tables: { kind: TABLE_KIND, max: DOMAIN_LIMITS.MAX_IMPORT_TABLES, fields: ['externalId', ...TABLE_KIND.fields] },
  guests: { kind: GUEST_KIND, max: DOMAIN_LIMITS.MAX_IMPORT_GUESTS, fields: ['externalId', 'familyExternalId', ...guestFields] },
  relationships: { kind: RELATIONSHIP_KIND, max: DOMAIN_LIMITS.MAX_IMPORT_RELATIONSHIPS, fields: ['guestExternalIdA', 'guestExternalIdB', ...RELATIONSHIP_KIND.fields] },
});

const SECTION_NAMES = Object.keys(IMPORT_SECTIONS);

/** Reference fields have another name in the document than in the entity. */
const DOCUMENT_FIELD = Object.freeze({ familyId: 'familyExternalId', guestIdA: 'guestExternalIdA', guestIdB: 'guestExternalIdB' });

/**
 * @typedef {{ externalId: string, entity: object }} ImportRow  `externalId` names the row in reports. A
 *   relationship has none, so it is named after its two guests.
 * @typedef {Record<'families'|'tables'|'guests'|'relationships', Array<ImportRow>>} ImportRows
 * @typedef {Record<'families'|'tables'|'guests'|'relationships', Set<string>>} ExistingIds
 */

/**
 * The client names the import, so that it can send the same one again (`ARCHITECTURE.md` §5.7).
 * @param {unknown} importId  A ULID, with or without the prefix `imp_`.
 * @returns {string}
 */
export function parseImportId(importId) {
  const prefix = `${ID_PREFIX.IMPORT}_`;
  const id = typeof importId === 'string' && !importId.startsWith(prefix) ? prefix + importId : importId;
  if (!isValidEntityId(id, ID_PREFIX.IMPORT)) {
    throw new InputValidationError('The import needs a valid ID.', {
      code: 'INVALID_ID',
      field: 'importId',
      message: '"importId" must be a ULID that the client generates. Sending the same import again needs the same ID.',
    });
  }
  return id;
}

/** JSON with sorted keys, so that the order of the fields does not matter. */
const canonicalJson = (value) =>
  JSON.stringify(value, (_key, entry) => (isObject(entry) ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1))) : entry));

/** Fingerprint of an import document, without its ID. */
export const hashImportDocument = ({ importId: _importId, ...content }) => createHash('sha256').update(canonicalJson(content)).digest('hex');

const isExternalId = (value) => isNonEmptyBoundedString(value, DOMAIN_LIMITS.MAX_EXTERNAL_ID_LENGTH);

/**
 * Check a whole import document and turn its rows into entities. Every row must be valid, and every
 * reference must lead to a row of the document or to a record that an earlier import created.
 *
 * @param {object} document
 * @param {{ event: import('@shaadi/domain').WeddingEvent, existing: ExistingIds, now: string }} context
 * @returns {ImportRows}
 * @throws {InputValidationError} that lists the problems as `{ entityType, index, externalId, field, code, message }`
 */
export function parseImportDocument(document, { event, existing, now }) {
  const eventId = event.id;
  const problems = unknownFieldIssues(document, ['importId', ...SECTION_NAMES]);

  const reporter = (name, index, externalId) => ({ entityId: _entityId, field, ...issue }) =>
    problems.push({ ...issue, entityType: IMPORT_SECTIONS[name].kind.type, index, externalId, ...(field ? { field: DOCUMENT_FIELD[field] ?? field } : {}) });

  /** The rows of a section that are worth a closer look. */
  function rowsOf(name) {
    const { max, fields } = IMPORT_SECTIONS[name];
    const list = document[name] ?? [];
    if (!Array.isArray(list)) {
      problems.push({ code: 'INVALID_LIST', field: name, message: `"${name}" must be a list.` });
      return [];
    }
    if (list.length > max) {
      problems.push({ ruleId: 'IV-06', code: 'IMPORT_LIMIT_EXCEEDED', field: name, message: `One import can have at most ${max} ${name} (got ${list.length}).` });
      return [];
    }
    return list.flatMap((values, index) => {
      if (!isObject(values)) {
        reporter(name, index, null)({ code: 'INVALID_ROW', message: 'The row must be an object.' });
        return [];
      }
      unknownFieldIssues(values, fields).forEach(reporter(name, index, isExternalId(values.externalId) ? values.externalId.trim() : null));
      return [{ values, index }];
    });
  }

  /** Read a section whose rows have an external ID. `derive` returns the fields that are not copied from the row. */
  function readEntities(name, derive = () => ({})) {
    const { kind } = IMPORT_SECTIONS[name];
    const seen = new Set();
    return rowsOf(name).flatMap(({ values, index }) => {
      if (!isExternalId(values.externalId)) {
        reporter(name, index, null)({ code: 'INVALID_EXTERNAL_ID', field: 'externalId', message: `The row needs an "externalId" of at most ${DOMAIN_LIMITS.MAX_EXTERNAL_ID_LENGTH} characters.` });
        return [];
      }
      const externalId = values.externalId.trim();
      const report = reporter(name, index, externalId);
      if (seen.has(externalId)) {
        report({ code: 'DUPLICATE_EXTERNAL_ID', field: 'externalId', message: `"${externalId}" is used by more than one row.` });
        return [];
      }
      seen.add(externalId);
      const given = { ...pick(values, kind.fields), ...derive(values, report), externalId };
      const entity = kind.create({ ...given, id: generateImportId(eventId, kind.type, externalId), eventId, createdAt: now });
      kind.validate({ ...entity, ...given }, { eventId }).errors.forEach(report);
      return [{ externalId, entity }];
    });
  }

  const knownIds = (name, rows) => new Set([...existing[name], ...rows.map(({ entity }) => entity.id)]);

  /** ID of the record that a reference means. If there is none, that is reported and the result is `null`. */
  function resolve(entityType, known, externalId, field, code, report) {
    const id = isExternalId(externalId) ? generateImportId(eventId, entityType, externalId) : null;
    if (id && known.has(id)) return id;
    report({ code, field, message: `"${field}" must be the externalId of a row in this document or in an earlier import.` });
    return null;
  }

  const families = readEntities('families');
  const tables = readEntities('tables', (values) => (Object.hasOwn(values, 'capacity') ? {} : { capacity: event.defaultTableCapacity }));
  const knownFamilies = knownIds('families', families);
  const guests = readEntities('guests', ({ familyExternalId }, report) => ({
    familyId: familyExternalId === undefined || familyExternalId === null ? null : resolve(ENTITY_TYPE.FAMILY, knownFamilies, familyExternalId, 'familyExternalId', 'UNKNOWN_FAMILY_REFERENCE', report),
  }));

  const knownGuests = knownIds('guests', guests);
  const seenPairs = new Set();
  const relationships = rowsOf('relationships').flatMap(({ values, index }) => {
    const externalId = [values.guestExternalIdA, values.guestExternalIdB].map((id) => (isExternalId(id) ? id : '?')).join(' / ');
    const report = reporter('relationships', index, externalId);
    const [guestIdA, guestIdB] = ['guestExternalIdA', 'guestExternalIdB'].map((field) => resolve(ENTITY_TYPE.GUEST, knownGuests, values[field], field, 'UNKNOWN_GUEST_REFERENCE', report));
    if (!guestIdA || !guestIdB) return [];
    const defaultPriority = values.type === RELATION_TYPE.FRIEND ? FRIEND_PRIORITY.NORMAL : null;
    const given = { priority: defaultPriority, ...pick(values, RELATIONSHIP_KIND.fields), guestIdA, guestIdB, eventId };
    const { errors } = RELATIONSHIP_KIND.validate(given, { eventId, seenPairs });
    errors.forEach((issue) => report(issue.code === 'DUPLICATE_RELATIONSHIP_PAIR' ? { ...issue, message: 'This pair of guests is listed more than once.' } : issue));
    return errors.length > 0 ? [] : [{ externalId, entity: RELATIONSHIP_KIND.create({ ...given, createdAt: now }) }];
  });

  const rows = { families, tables, guests, relationships };
  for (const name of SECTION_NAMES) {
    const { max, code } = IMPORT_SECTIONS[name].kind.limit;
    const total = knownIds(name, rows[name]).size;
    if (total > max) problems.push({ ruleId: 'IV-06', code, field: name, message: `The event would have ${total} ${name}; at most ${max} are allowed.` });
  }

  if (problems.length > 0) {
    const count = problems.length === 1 ? '1 error' : `${problems.length} errors`;
    const listed = problems.length > MAX_LISTED_ROWS ? ` The first ${MAX_LISTED_ROWS} are listed.` : '';
    throw new InputValidationError(`The import document has ${count}; nothing was imported.${listed}`, problems.slice(0, MAX_LISTED_ROWS));
  }
  return rows;
}
