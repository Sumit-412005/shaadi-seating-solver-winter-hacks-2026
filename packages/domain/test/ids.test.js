import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ENTITY_TYPE,
  ID_PREFIX,
  InputValidationError,
  buildRelationshipId,
  derivePlanIdFromJobId,
  encodeCrockfordBase32,
  generateId,
  generateImportId,
  generateUlid,
  isValidEntityId,
  isValidImportSuffix,
  isValidUlid,
  parseEntityId,
  parseRelationshipId,
  sha256Bytes,
  sha256Hex,
} from '../src/index.js';

describe('IDs, pure-JS SHA-256, ULIDs, and import IDs', () => {
  it('computes FIPS 180-4 SHA-256 digests matching node:crypto', () => {
    const vectors = [
      '',
      'abc',
      'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
      'evt_01J00000000000000000000000|GUEST|ext-guest-42',
      'Sharma Family — नानक & दादी',
    ];
    for (const text of vectors) {
      const expected = createHash('sha256').update(text, 'utf8').digest('hex');
      expect(sha256Hex(text)).toBe(expected);
      expect(sha256Bytes(text)).toBeInstanceOf(Uint8Array);
      expect(sha256Bytes(text).length).toBe(32);
    }
  });

  it('generates valid chronologically sortable ULIDs', () => {
    const earlier = generateUlid({
      timestampMs: 1_700_000_000_000,
      randomBytes: new Uint8Array(10).fill(0x11),
    });
    const later = generateUlid({
      timestampMs: 1_700_000_001_000,
      randomBytes: new Uint8Array(10).fill(0x11),
    });
    expect(isValidUlid(earlier)).toBe(true);
    expect(isValidUlid(later)).toBe(true);
    expect(earlier < later).toBe(true);
    expect(isValidUlid('invalid')).toBe(false);
    expect(isValidUlid('0123456789ABCDEFGHJKMNPQRI')).toBe(false); // 'I' excluded in Crockford
  });

  it('generates prefixed entity IDs and rejects unsupported prefixes', () => {
    const eventId = generateId(ID_PREFIX.EVENT);
    const guestId = generateId(ID_PREFIX.GUEST);
    expect(isValidEntityId(eventId, ID_PREFIX.EVENT)).toBe(true);
    expect(isValidEntityId(eventId, ID_PREFIX.GUEST)).toBe(false);
    expect(isValidEntityId(guestId, ID_PREFIX.GUEST)).toBe(true);

    expect(() => generateId(ID_PREFIX.RELATIONSHIP)).toThrow(InputValidationError);
    expect(() => generateId('bogus')).toThrow(InputValidationError);
  });

  it('produces deterministic import IDs matching <prefix>_x + 25 Crockford Base32 chars', () => {
    const eventId = generateId(ID_PREFIX.EVENT, {
      timestampMs: 1_700_000_000_000,
      randomBytes: new Uint8Array(10).fill(1),
    });

    const g1 = generateImportId(eventId, ENTITY_TYPE.GUEST, 'row-101');
    const g1Repeat = generateImportId(eventId, ENTITY_TYPE.GUEST, '  row-101  ');
    const g2 = generateImportId(eventId, ENTITY_TYPE.GUEST, 'row-102');
    const t1 = generateImportId(eventId, ENTITY_TYPE.TABLE, 'row-101');
    const f1 = generateImportId(eventId, ENTITY_TYPE.FAMILY, 'row-101');

    expect(g1).toBe(g1Repeat);
    expect(g1).not.toBe(g2);
    expect(g1).not.toBe(t1);
    expect(g1).not.toBe(f1);

    expect(g1.startsWith('gst_x')).toBe(true);
    expect(t1.startsWith('tbl_x')).toBe(true);
    expect(f1.startsWith('fam_x')).toBe(true);

    expect(isValidImportSuffix(g1.slice(4))).toBe(true);
    expect(isValidEntityId(g1, ID_PREFIX.GUEST)).toBe(true);
    expect(isValidEntityId(t1, ID_PREFIX.TABLE)).toBe(true);
    expect(isValidEntityId(f1, ID_PREFIX.FAMILY)).toBe(true);

    expect(() => generateImportId('bad_id', ENTITY_TYPE.GUEST, 'x')).toThrow(InputValidationError);
    expect(() => generateImportId(eventId, ENTITY_TYPE.JOB, 'x')).toThrow(InputValidationError);
    expect(() => generateImportId(eventId, ENTITY_TYPE.GUEST, '   ')).toThrow(InputValidationError);
  });

  it('builds and parses symmetric relationship IDs with sorted endpoints', () => {
    const gA = generateId(ID_PREFIX.GUEST, {
      timestampMs: 1_700_000_000_000,
      randomBytes: new Uint8Array(10).fill(1),
    });
    const gB = generateId(ID_PREFIX.GUEST, {
      timestampMs: 1_700_000_005_000,
      randomBytes: new Uint8Array(10).fill(2),
    });

    const rel1 = buildRelationshipId(gA, gB);
    const rel2 = buildRelationshipId(gB, gA);
    expect(rel1).toBe(rel2);
    expect(rel1).toBe(`rel_${gA}__${gB}`);
    expect(isValidEntityId(rel1, ID_PREFIX.RELATIONSHIP)).toBe(true);
    expect(parseRelationshipId(rel1)).toEqual({ guestIdA: gA, guestIdB: gB });

    expect(parseRelationshipId(`rel_${gB}__${gA}`)).toBeNull();
    expect(() => buildRelationshipId(gA, gA)).toThrow(InputValidationError);
  });

  it('derives deterministic plan IDs from job IDs and parses entity IDs', () => {
    const jobId = generateId(ID_PREFIX.JOB, {
      timestampMs: 1_700_000_000_000,
      randomBytes: new Uint8Array(10).fill(9),
    });
    const planId = derivePlanIdFromJobId(jobId);
    expect(planId).toBe(`pln_${jobId.slice(4)}`);
    expect(isValidEntityId(planId, ID_PREFIX.PLAN)).toBe(true);
    expect(parseEntityId(planId)).toEqual({ prefix: 'pln', suffix: jobId.slice(4) });
    expect(parseEntityId('bad')).toBeNull();
    expect(() => derivePlanIdFromJobId('pln_01ARZ3NDEKTSV4RRFFQ69G5FAV')).toThrow(InputValidationError);
  });

  it('validates encodeCrockfordBase32 inputs', () => {
    expect(() => encodeCrockfordBase32(new Uint8Array(2), 4)).toThrow(InputValidationError);
    expect(encodeCrockfordBase32(new Uint8Array([0, 0]), 3)).toBe('000');
  });
});
