import { ConflictError, ID_PREFIX, IMPORT_STATUS, createImportJob, encodeCrockfordBase32, generateSampleWedding, sha256Bytes } from '@shaadi/domain';
import { MAX_LISTED_ROWS } from '../config.js';
import { assertNoIssues, pick, unknownFieldIssues } from '../validation/fields.js';
import { IMPORT_SECTIONS, hashImportDocument, parseImportDocument, parseImportId } from '../validation/importDocument.js';
import { seedIssues } from '../validation/optimizerInput.js';
import { IMPORT_KIND, requireEntity } from './entities.js';
import { importView } from './views.js';

const DEFAULT_SAMPLE_SEED = 20261218;

/** Why a valid row is missing in the event. Both are solved by sending the same import again. */
const FAILURE_REASON = Object.freeze({
  NOT_WRITTEN: 'The database did not accept the row.',
  DEPENDENCY_FAILED: 'The row refers to another row that could not be written.',
});

/** IDs of the records that a row needs. @param {object} entity */
const referencesOf = {
  families: () => [],
  tables: () => [],
  guests: ({ familyId }) => (familyId ? [familyId] : []),
  relationships: ({ guestIdA, guestIdB }) => [guestIdA, guestIdB],
};

/** The sample wedding as an import document (`FR-15`). */
function sampleDocument(seed) {
  const sample = generateSampleWedding({ seed });
  const externalIdOf = new Map([...sample.families, ...sample.guests].map((entity) => [entity.id, entity.externalId]));
  const copy = (name, rows) => rows.map((row) => pick(row, IMPORT_SECTIONS[name].fields));
  return {
    families: copy('families', sample.families),
    tables: copy('tables', sample.tables),
    guests: copy('guests', sample.guests).map((row, i) => ({ ...row, familyExternalId: externalIdOf.get(sample.guests[i].familyId) ?? null })),
    relationships: copy('relationships', sample.relationships).map((row, i) => ({
      ...row,
      guestExternalIdA: externalIdOf.get(sample.relationships[i].guestIdA),
      guestExternalIdB: externalIdOf.get(sample.relationships[i].guestIdB),
    })),
  };
}

/** Loading the same sample twice is the same import, so a second click does nothing. */
const sampleImportId = (eventId, seed) => `${ID_PREFIX.IMPORT}_${encodeCrockfordBase32(sha256Bytes(`${eventId}|SAMPLE|${seed}`), 26)}`;

/**
 * Bulk import of seating data (`FR-15`, `ARCHITECTURE.md` §5.7). An import only creates: records that are
 * already there are skipped, never overwritten. It is not atomic, but it can be repeated with the same ID
 * until every row is there.
 * @param {import('./index.js').ServiceContext} context
 */
export function createImportService({ repositories, access, history, now }) {
  const { imports } = repositories;

  async function readExistingIds(eventId) {
    const names = Object.keys(IMPORT_SECTIONS);
    const lists = await Promise.all(names.map((name) => repositories[name].listAll(eventId)));
    return Object.fromEntries(names.map((name, i) => [name, new Set(lists[i].map((entity) => entity.id))]));
  }

  /** Write the rows that are missing. A row whose family or guest could not be written is not written either. */
  async function writeRows(rows, existing) {
    const present = new Set(Object.values(existing).flatMap((ids) => [...ids]));
    const counts = {};
    const failures = [];
    for (const [name, { kind }] of Object.entries(IMPORT_SECTIONS)) {
      const missing = rows[name].filter(({ entity }) => !existing[name].has(entity.id));
      const writable = missing.filter(({ entity }) => referencesOf[name](entity).every((id) => present.has(id)));
      const { failedIds } = await imports.writeEntities(kind.type, writable.map(({ entity }) => entity));
      const written = new Set(writable.map(({ entity }) => entity.id).filter((id) => !failedIds.has(id)));
      written.forEach((id) => present.add(id));
      const failed = missing.filter(({ entity }) => !written.has(entity.id));
      failures.push(
        ...failed.map(({ externalId, entity }) => ({
          entityType: kind.type,
          externalId,
          reason: failedIds.has(entity.id) ? FAILURE_REASON.NOT_WRITTEN : FAILURE_REASON.DEPENDENCY_FAILED,
        })),
      );
      counts[name] = { requested: rows[name].length, created: written.size, skippedExisting: rows[name].length - missing.length, failed: failed.length };
    }
    return { status: failures.length === 0 ? IMPORT_STATUS.COMPLETED : IMPORT_STATUS.PARTIAL_FAILURE, counts, failures: failures.slice(0, MAX_LISTED_ROWS) };
  }

  /** An ID stands for one document. Another document under it is a mistake of the client, not a repetition. */
  function assertSameDocument(importJob, documentHash) {
    if (importJob.documentHash !== documentHash) {
      throw new ConflictError('This import ID was already used for another document. Use a new ID.', { code: 'IMPORT_ID_REUSED', details: { entityType: IMPORT_KIND.type, entityId: importJob.id } });
    }
  }

  async function run(caller, event, document) {
    const importId = parseImportId(document.importId);
    const documentHash = hashImportDocument(document);
    const previous = await imports.get(event.id, importId);
    if (previous) {
      assertSameDocument(previous, documentHash);
      if (previous.status === IMPORT_STATUS.COMPLETED) return importView(previous);
    }
    const existing = await readExistingIds(event.id);
    const rows = parseImportDocument(document, { event, existing, now: now() });

    const { importJob, isNew } = await imports.begin(createImportJob({ id: importId, eventId: event.id, documentHash, createdAt: now() }), { now: now() });
    assertSameDocument(importJob, documentHash); // Another request may have used the ID a moment ago.
    if (!isNew) await imports.resume(importJob, { now: now() });

    const finished = { ...importJob, ...(await writeRows(rows, existing)) };
    return importView(await imports.finish(finished, { history: history.dataImported(caller, finished), now: now() }));
  }

  return {
    /**
     * @param {object} document  `{ importId, families?, tables?, guests?, relationships? }`
     * @returns {Promise<object>} The import with its counts per section. `status` is `PARTIAL_FAILURE` when
     *   rows are missing; `failures` then names them, and the same request writes only those.
     */
    async importDocument(caller, eventId, document) {
      return run(caller, await access.requireEvent(caller, eventId), document);
    },

    /** Create the deterministic 400-guest sample wedding in an event. */
    async importSample(caller, eventId, input) {
      const event = await access.requireEvent(caller, eventId);
      const { seed = DEFAULT_SAMPLE_SEED, importId = sampleImportId(eventId, seed) } = input;
      assertNoIssues('The sample request is not valid.', [...unknownFieldIssues(input, ['importId', 'seed']), ...seedIssues(seed, 'seed')]);
      return run(caller, event, { importId, ...sampleDocument(seed) });
    },

    async get(caller, eventId, importId) {
      await access.requireEvent(caller, eventId);
      return importView(await requireEntity(IMPORT_KIND, imports, eventId, importId));
    },
  };
}
