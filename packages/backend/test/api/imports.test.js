/** Bulk import (`FR-15`, `AC-10`, `ARCHITECTURE.md` §5.7). */
import { generateSampleWedding, validateEventSnapshot } from '@shaadi/domain';
import { beforeEach, describe, expect, test } from 'vitest';
import { WEDDING, createTestBackend, createWorld, importId } from '../helpers/backend.js';

const DOCUMENT = { importId: importId(1), ...WEDDING };

let world;
let url;
beforeEach(async () => {
  world = await createWorld({ data: null });
  url = `${world.event}/import`;
});

const dataVersion = async () => (await world.getEvent()).dataVersion;
const counts = async () => (await world.must(200, 'GET', world.event)).counts;
const total = (importJob, name) => Object.values(importJob.counts).reduce((sum, section) => sum + section[name], 0);

describe('a valid document', () => {
  test('creates every row with its references, once', async () => {
    const { must, snapshot, history, id } = world;
    const { import: result } = await must(200, 'POST', url, DOCUMENT);
    expect(result).toEqual({
      id: `imp_${importId(1)}`,
      eventId: world.eventId,
      status: 'COMPLETED',
      counts: {
        families: { requested: 2, created: 2, skippedExisting: 0, failed: 0 },
        tables: { requested: 3, created: 3, skippedExisting: 0, failed: 0 },
        guests: { requested: 13, created: 13, skippedExisting: 0, failed: 0 },
        relationships: { requested: 2, created: 2, skippedExisting: 0, failed: 0 },
      },
      failures: [],
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    expect(await counts()).toEqual({ families: 2, guests: 13, relationships: 2, tables: 3 });
    const data = await snapshot();
    expect(validateEventSnapshot(data).errors).toEqual([]);
    expect(data.guests.find((g) => g.externalId === 'g1')).toMatchObject({
      id: id.guest('g1'), firstName: 'Asha', lastName: 'Sharma', familyId: id.family('sharma'), requiresWheelchair: true, requiresWarmSeating: true, dietaryNotes: 'No peanuts', version: 1,
    });
    expect(data.relationships.find((r) => r.type === 'FRIEND')).toMatchObject({ id: id.relationship('g8', 'g9'), priority: 2 });
    expect((await must(200, 'GET', `${world.event}/imports/${result.id}`)).import).toEqual(result);
    expect(await history()).toMatchObject([{ action: 'DATA_IMPORTED', actorId: 'planner', summary: 'Import: 20 records created, 0 already there, 0 failed.' }]);
  });

  test('AC-10: sent again, it returns the same result and creates nothing', async () => {
    const { must, backend } = world;
    const first = await must(200, 'POST', url, DOCUMENT);
    const writes = backend.writes();
    expect(await must(200, 'POST', url, DOCUMENT)).toEqual(first);
    // The order of the fields does not make another document.
    const reordered = Object.fromEntries(Object.entries(DOCUMENT).reverse());
    expect(await must(200, 'POST', url, { ...reordered, guests: DOCUMENT.guests.map((g) => Object.fromEntries(Object.entries(g).reverse())) })).toEqual(first);
    expect(backend.writes()).toBe(writes);
  });

  test('AC-10: the same rows under a new ID create nothing and change nothing', async () => {
    const { must, getGuest, id } = world;
    await must(200, 'POST', url, DOCUMENT);
    await must(200, 'PATCH', `${world.event}/guests/${id.guest('g2')}`, { version: 1, lastName: 'Rao' });
    const { import: second } = await must(200, 'POST', url, { ...DOCUMENT, importId: importId(2) });
    expect([total(second, 'created'), total(second, 'skippedExisting')]).toEqual([0, 20]);
    expect((await getGuest('g2')).lastName).toBe('Rao');
    expect(await counts()).toEqual({ families: 2, guests: 13, relationships: 2, tables: 3 });
  });

  test('an ID cannot be used again for another document', async () => {
    const { must, refused } = world;
    await must(200, 'POST', url, DOCUMENT);
    await refused(409, 'IMPORT_ID_REUSED', 'POST', url, { ...DOCUMENT, families: [...DOCUMENT.families, { externalId: 'rao', name: 'Rao' }] });
  });

  test('rows can refer to records of an earlier import', async () => {
    const { must, getGuest, id } = world;
    await must(200, 'POST', url, DOCUMENT);
    const { import: result } = await must(200, 'POST', url, {
      importId: importId(2),
      guests: [{ externalId: 'g14', firstName: 'Nina', familyExternalId: 'sharma' }],
      relationships: [{ guestExternalIdA: 'g14', guestExternalIdB: 'g10', type: 'FRIEND' }],
    });
    expect(total(result, 'created')).toBe(2);
    expect((await getGuest('g14')).familyId).toBe(id.family('sharma'));
  });

  test('a table without a capacity gets the default of the event, and an empty document is complete', async () => {
    const { must, snapshot } = world;
    await must(200, 'POST', url, { importId: importId(1), tables: [{ externalId: 't', label: 'T' }] });
    expect((await snapshot()).tables[0].capacity).toBe(10);
    expect((await must(200, 'POST', url, { importId: importId(2) })).import.status).toBe('COMPLETED');
  });

  test('makes earlier plans stale', async () => {
    const { must, activatePlan, event } = world;
    await must(200, 'POST', url, DOCUMENT);
    await activatePlan();
    await must(200, 'POST', url, { importId: importId(2), guests: [{ externalId: 'g14', firstName: 'Nina' }] });
    expect((await must(200, 'GET', `${event}/plans/active`)).plan.isStale).toBe(true);
  });
});

describe('a document with errors', () => {
  const issuesOf = async (document) => (await world.refused(422, 'INPUT_INVALID', 'POST', url, { importId: importId(1), ...document })).details;

  test('is refused as a whole, with the row and the reason of every problem', async () => {
    const details = await issuesOf({
      families: [{ externalId: 'sharma', name: 'Sharma' }, { externalId: 'sharma', name: 'Again' }, { name: 'Nobody' }],
      tables: [{ externalId: 't1', label: 'T1', capacity: 4, wheelchairSlots: 5 }],
      guests: [
        { externalId: 'g1', firstName: 'Asha', familyExternalId: 'verma' },
        { externalId: 'g2', firstName: '', rsvpStatus: 'MAYBE' },
        { externalId: 'g3', firstName: 'Chand', requiresWheelchiar: true },
        'g4',
      ],
      relationships: [
        { guestExternalIdA: 'g1', guestExternalIdB: 'g99', type: 'FRIEND' },
        { guestExternalIdA: 'g1', guestExternalIdB: 'g3', type: 'CONFLICT' },
        { guestExternalIdA: 'g3', guestExternalIdB: 'g1', type: 'FRIEND' },
        { guestExternalIdA: 'g1', guestExternalIdB: 'g1', type: 'FRIEND' },
      ],
    });
    const found = details.map(({ entityType, index, externalId, code, field }) => [entityType, index, externalId, code, field]);
    expect(found).toEqual(
      expect.arrayContaining([
        ['FAMILY', 1, 'sharma', 'DUPLICATE_EXTERNAL_ID', 'externalId'],
        ['FAMILY', 2, null, 'INVALID_EXTERNAL_ID', 'externalId'],
        ['TABLE', 0, 't1', expect.any(String), 'wheelchairSlots'],
        ['GUEST', 0, 'g1', 'UNKNOWN_FAMILY_REFERENCE', 'familyExternalId'],
        ['GUEST', 1, 'g2', expect.any(String), 'firstName'],
        ['GUEST', 1, 'g2', expect.any(String), 'rsvpStatus'],
        ['GUEST', 2, 'g3', 'UNKNOWN_FIELD', 'requiresWheelchiar'],
        ['GUEST', 3, null, 'INVALID_ROW', undefined],
        ['RELATIONSHIP', 0, 'g1 / g99', 'UNKNOWN_GUEST_REFERENCE', 'guestExternalIdB'],
        ['RELATIONSHIP', 2, 'g3 / g1', 'DUPLICATE_RELATIONSHIP_PAIR', undefined],
      ]),
    );
    // A pair with itself is an error too; its code belongs to the domain.
    expect(found.some(([type, index]) => type === 'RELATIONSHIP' && index === 3)).toBe(true);
    for (const issue of details) expect(issue.message).toEqual(expect.any(String));
    expect(await counts()).toEqual({ families: 0, guests: 0, relationships: 0, tables: 0 });
    expect(await dataVersion()).toBe(1);
  });

  test.each([
    ['no ID', { importId: undefined }, 'INVALID_ID'],
    ['an ID that is no ULID', { importId: 'my-import' }, 'INVALID_ID'],
    ['an unknown section', { seats: [] }, 'UNKNOWN_FIELD'],
    ['a section that is no list', { guests: { g1: {} } }, 'INVALID_LIST'],
    ['more than 500 guests', { guests: Array.from({ length: 501 }, (_, i) => ({ externalId: `x${i}`, firstName: 'A' })) }, 'IMPORT_LIMIT_EXCEEDED'],
  ])('%s', async (_label, document, code) => {
    expect((await issuesOf(document)).map((issue) => issue.code)).toContain(code);
  });

  test('the limits of the event count existing and new records together', async () => {
    const { must } = world;
    const families = (from, n) => Array.from({ length: n }, (_, i) => ({ externalId: `f${from + i}`, name: `Family ${from + i}` }));
    await must(200, 'POST', url, { importId: importId(1), families: families(0, 200) });
    await must(200, 'POST', url, { importId: importId(2), families: families(200, 200) });
    expect(await issuesOf({ importId: importId(3), families: families(350, 151) })).toMatchObject([{ ruleId: 'IV-06', code: 'MAX_FAMILIES_EXCEEDED' }]);
    // 50 of these are there already, so the event ends up with exactly 500.
    await must(200, 'POST', url, { importId: importId(3), families: families(350, 150) });
    expect((await counts()).families).toBe(500);
  });

  test('a long list of problems is cut, but their number is not', async () => {
    const response = await world.call('POST', url, { importId: importId(1), guests: Array.from({ length: 300 }, (_, i) => ({ externalId: `x${i}` })) });
    expect(response.body.error.message).toBe('The import document has 300 errors; nothing was imported. The first 200 are listed.');
    expect(response.body.error.details).toHaveLength(200);
  });
});

describe('an import that does not get through', () => {
  /** Reject these rows, whatever else is in their batch. */
  const rejectRows = (...ids) => {
    const isRejected = ({ put }) => ids.some((rejected) => put?.SK.endsWith(rejected));
    world.backend.faults.batchWrite = async (batchWrite, requests) => {
      const accepted = requests.filter((request) => !isRejected(request));
      if (accepted.length > 0) await batchWrite(accepted);
      return { unprocessed: requests.filter(isRejected) };
    };
  };

  test('AC-10: reports the missing rows, never leaves a reference to one, and the next try writes only those', async () => {
    const { backend, must, snapshot, id, history } = world;
    rejectRows(id.family('patel'), id.guest('g8'));
    const { import: partial } = await must(207, 'POST', url, DOCUMENT);
    expect(partial.status).toBe('PARTIAL_FAILURE');
    expect(partial.counts).toEqual({
      families: { requested: 2, created: 1, skippedExisting: 0, failed: 1 },
      tables: { requested: 3, created: 3, skippedExisting: 0, failed: 0 },
      guests: { requested: 13, created: 8, skippedExisting: 0, failed: 5 },
      relationships: { requested: 2, created: 0, skippedExisting: 0, failed: 2 },
    });
    const reasons = Object.fromEntries(partial.failures.map((f) => [f.externalId, f.reason]));
    expect(Object.keys(reasons).sort()).toEqual(['g11', 'g2 / g5', 'g5', 'g6', 'g7', 'g8', 'g8 / g9', 'patel'].sort());
    expect(reasons.patel).toBe('The database did not accept the row.');
    expect(reasons.g5).toBe('The row refers to another row that could not be written.');
    expect(validateEventSnapshot(await snapshot()).errors).toEqual([]);
    expect((await must(200, 'GET', `${world.event}/imports/${partial.id}`)).import).toEqual(partial);

    delete backend.faults.batchWrite;
    const { import: completed } = await must(200, 'POST', url, DOCUMENT);
    expect([completed.status, total(completed, 'created'), total(completed, 'skippedExisting'), total(completed, 'failed')]).toEqual(['COMPLETED', 8, 12, 0]);
    expect(completed.failures).toEqual([]);
    expect(await counts()).toEqual({ families: 2, guests: 13, relationships: 2, tables: 3 });
    expect(validateEventSnapshot(await snapshot()).errors).toEqual([]);
    expect((await history()).map((e) => e.summary)).toEqual(['Import: 8 records created, 12 already there, 0 failed.', 'Import: 12 records created, 0 already there, 8 failed.']);
  });

  test('when the server stops in the middle, plans are stale and the import can be completed', async () => {
    const { backend, must, call, activatePlan, event } = world;
    await must(200, 'POST', url, DOCUMENT);
    await activatePlan();
    const more = { importId: importId(2), guests: Array.from({ length: 40 }, (_, i) => ({ externalId: `x${i}`, firstName: `Extra ${i}`, rsvpStatus: 'DECLINED' })) };

    for (let attempt = 1; attempt <= 2; attempt++) {
      // The final transaction never happens: the process is gone.
      let transactions = 0;
      backend.faults.transact = (transact, actions) => (++transactions === 1 ? transact(actions) : Promise.reject(new Error('Process stopped')));
      const before = await dataVersion();
      expect((await call('POST', url, more)).status).toBe(500);
      delete backend.faults.transact;
      expect((await must(200, 'GET', `${event}/imports/imp_${importId(2)}`)).import.status).toBe('IN_PROGRESS');
      expect(await dataVersion(), `attempt ${attempt}`).toBe(before + 1);
      expect((await must(200, 'GET', `${event}/plans/active`)).plan.isStale).toBe(true);
    }
    const { import: completed } = await must(200, 'POST', url, more);
    expect([completed.status, total(completed, 'created'), total(completed, 'skippedExisting')]).toEqual(['COMPLETED', 0, 40]);
    expect((await counts()).guests).toBe(53);
  });

  test('two identical requests at the same moment create every record once', async () => {
    const { call, must } = world;
    const results = await Promise.all([1, 2, 3].map(() => call('POST', url, DOCUMENT)));
    expect(results.some((r) => r.status === 200)).toBe(true);
    for (const r of results.filter((x) => x.status !== 200)) expect(r.status, JSON.stringify(r.body)).toBe(409);
    expect((await must(200, 'POST', url, DOCUMENT)).import.status).toBe('COMPLETED');
    expect(await counts()).toEqual({ families: 2, guests: 13, relationships: 2, tables: 3 });
  });

  test('an unknown import is a 404', async () => {
    await world.refused(404, 'NOT_FOUND', 'GET', `${world.event}/imports/imp_${importId(9)}`);
    await world.refused(404, 'NOT_FOUND', 'GET', `${world.event}/imports/nonsense`);
  });
});

describe('the sample wedding', () => {
  test('is created completely, with the content of the generator', async () => {
    const { must, snapshot } = world;
    const { import: result } = await must(200, 'POST', `${url}/sample`, {});
    expect(result.status).toBe('COMPLETED');
    const data = await snapshot();
    expect(validateEventSnapshot(data).errors).toEqual([]);

    const sample = generateSampleWedding({ seed: 20261218 });
    const externalIdOf = ({ families, guests }) => new Map([...families, ...guests].map((entity) => [entity.id, entity.externalId]));
    /** The content without the IDs, which depend on the event. */
    const content = (wedding) => {
      const externalId = externalIdOf(wedding);
      const strip = ({ id: _id, eventId: _eventId, createdAt: _createdAt, updatedAt: _updatedAt, version: _version, ...rest }) => rest;
      const sorted = (rows) => rows.map((row) => JSON.stringify(row, Object.keys(row).sort())).sort();
      return {
        families: sorted(wedding.families.map(strip)),
        tables: sorted(wedding.tables.map(strip)),
        guests: sorted(wedding.guests.map((g) => ({ ...strip(g), familyId: externalId.get(g.familyId) ?? null }))),
        relationships: sorted(wedding.relationships.map((r) => ({ type: r.type, priority: r.priority, notes: r.notes, pair: [externalId.get(r.guestIdA), externalId.get(r.guestIdB)].sort().join('-') }))),
      };
    };
    expect(content(data)).toEqual(content(sample));
    expect(await counts()).toEqual({ families: 69, guests: 440, relationships: 141, tables: 48 });
  });

  test('loaded twice, it is there once', async () => {
    const { must, backend } = world;
    const first = await must(200, 'POST', `${url}/sample`, {});
    const writes = backend.writes();
    expect(await must(200, 'POST', `${url}/sample`, {})).toEqual(first);
    expect(backend.writes()).toBe(writes);
  });

  test('can be another one, with a seed and an ID', async () => {
    const { must, refused, snapshot } = world;
    const { import: result } = await must(200, 'POST', `${url}/sample`, { seed: 7, importId: importId(3) });
    expect(result.id).toBe(`imp_${importId(3)}`);
    const names = (guests) => guests.map((g) => `${g.externalId} ${g.firstName} ${g.lastName}`).sort();
    expect(names((await snapshot()).guests)).toEqual(names(generateSampleWedding({ seed: 7 }).guests));
    expect((await refused(422, 'INPUT_INVALID', 'POST', `${url}/sample`, { seed: 1.5, size: 10 })).details.map((d) => d.code)).toEqual(['UNKNOWN_FIELD', 'INVALID_SEED']);
  });

  test('each event gets its own records', async () => {
    const backend = createTestBackend();
    const [a, b] = [await createWorld({ backend, data: null }), await createWorld({ backend, data: null })];
    for (const { must, event } of [a, b]) await must(200, 'POST', `${event}/import/sample`, {});
    const ids = new Set([...(await a.snapshot()).guests, ...(await b.snapshot()).guests].map((g) => g.id));
    expect(ids.size).toBe(880);
  });
});
