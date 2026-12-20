import { ENUM_VALUE_SETS, ID_PREFIX, IMPORT_ENTITY_PREFIX } from './enums.js';
import { InputValidationError } from './errors.js';

const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const IMPORT_SUFFIX_PATTERN = /^x[0-9A-HJKMNP-TV-Z]{25}$/;
const MAX_ULID_TIMESTAMP = 281474976710655; // 2^48 - 1

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const textEncoder = new TextEncoder();

/**
 * Right-rotate a 32-bit unsigned integer.
 * @param {number} value
 * @param {number} bits
 * @returns {number}
 */
function rotr(value, bits) {
  return (value >>> bits) | (value << (32 - bits));
}

/**
 * Pure-JS synchronous SHA-256 implementation (FIPS 180-4) for deterministic import IDs.
 * Keeps packages/domain independent of node:crypto and async WebCrypto.
 * @param {string} text
 * @returns {Uint8Array}
 */
export function sha256Bytes(text) {
  if (typeof text !== 'string') {
    throw new InputValidationError('sha256Bytes requires a string input.');
  }
  const input = textEncoder.encode(text);
  const bitLen = input.length * 8;
  // Message + 0x80 + zero padding + 8-byte big-endian length, rounded up to 64-byte blocks.
  const paddedLen = Math.ceil((input.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(input);
  padded[input.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

/**
 * Compute lowercase hexadecimal SHA-256 digest of a UTF-8 string.
 * @param {string} text
 * @returns {string}
 */
export function sha256Hex(text) {
  const bytes = sha256Bytes(text);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Encode bytes MSB-first into a Crockford Base32 string of exact length.
 * @param {Uint8Array} bytes
 * @param {number} length
 * @returns {string}
 */
export function encodeCrockfordBase32(bytes, length) {
  if (!(bytes instanceof Uint8Array)) {
    throw new InputValidationError('encodeCrockfordBase32 requires a Uint8Array.');
  }
  if (!Number.isInteger(length) || length < 1) {
    throw new InputValidationError('encodeCrockfordBase32 requires a positive integer length.');
  }
  if (bytes.length * 8 < length * 5) {
    throw new InputValidationError('Not enough bytes to encode requested Crockford Base32 length.');
  }

  let result = '';
  let buffer = 0;
  let bitsInBuffer = 0;
  let byteIndex = 0;

  while (result.length < length) {
    if (bitsInBuffer < 5) {
      buffer = (buffer << 8) | bytes[byteIndex++];
      bitsInBuffer += 8;
    }
    bitsInBuffer -= 5;
    const index = (buffer >>> bitsInBuffer) & 0x1f;
    result += CROCKFORD_ALPHABET[index];
  }

  return result;
}

/**
 * Generate a 26-character Crockford Base32 ULID.
 * @param {{ timestampMs?: number, randomBytes?: Uint8Array }} [options]
 * @returns {string}
 */
export function generateUlid({ timestampMs = Date.now(), randomBytes } = {}) {
  if (
    typeof timestampMs !== 'number' ||
    !Number.isInteger(timestampMs) ||
    timestampMs < 0 ||
    timestampMs > MAX_ULID_TIMESTAMP
  ) {
    throw new InputValidationError('ULID timestampMs must be an integer between 0 and 2^48 - 1.');
  }

  let rand = randomBytes;
  if (rand === undefined) {
    if (!globalThis.crypto || typeof globalThis.crypto.getRandomValues !== 'function') {
      throw new InputValidationError('globalThis.crypto.getRandomValues is unavailable; pass randomBytes explicitly.');
    }
    rand = new Uint8Array(10);
    globalThis.crypto.getRandomValues(rand);
  } else if (!(rand instanceof Uint8Array) || rand.length < 10) {
    throw new InputValidationError('randomBytes must be a Uint8Array of at least 10 bytes.');
  }

  let timePart = '';
  let t = timestampMs;
  for (let i = 0; i < 10; i++) {
    const mod = t % 32;
    timePart = CROCKFORD_ALPHABET[mod] + timePart;
    t = Math.floor(t / 32);
  }

  const randomPart = encodeCrockfordBase32(rand, 16);
  return `${timePart}${randomPart}`;
}

/**
 * Generate a prefixed entity ID (`<prefix>_<ULID>`).
 * Relationships must use `buildRelationshipId(guestIdA, guestIdB)` instead.
 * @param {string} prefix
 * @param {{ timestampMs?: number, randomBytes?: Uint8Array }} [options]
 * @returns {string}
 */
export function generateId(prefix, options = {}) {
  if (!ENUM_VALUE_SETS.ID_PREFIX.has(prefix) || prefix === ID_PREFIX.RELATIONSHIP) {
    throw new InputValidationError(`Unsupported ID prefix for ULID generation: "${prefix}".`);
  }
  return `${prefix}_${generateUlid(options)}`;
}

/**
 * Compute a deterministic entity ID for bulk import (`ADR-011`):
 * `<prefix>_x` + first 25 Crockford Base32 chars of `SHA-256(eventId | entityType | externalId)`.
 * @param {string} eventId
 * @param {'FAMILY'|'GUEST'|'TABLE'} entityType
 * @param {string} externalId
 * @returns {string}
 */
export function generateImportId(eventId, entityType, externalId) {
  if (!isValidEntityId(eventId, ID_PREFIX.EVENT)) {
    throw new InputValidationError('generateImportId requires a valid eventId (evt_...).');
  }
  const prefix = IMPORT_ENTITY_PREFIX[entityType];
  if (!prefix) {
    throw new InputValidationError(`generateImportId does not support entityType "${entityType}".`);
  }
  if (typeof externalId !== 'string' || externalId.trim().length === 0) {
    throw new InputValidationError('generateImportId requires a non-empty externalId.');
  }
  const digest = sha256Bytes(`${eventId}|${entityType}|${externalId.trim()}`);
  return `${prefix}_x${encodeCrockfordBase32(digest, 25)}`;
}

/**
 * Check whether a string is a valid 26-character Crockford Base32 ULID.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidUlid(value) {
  return typeof value === 'string' && ULID_PATTERN.test(value);
}

/**
 * Check whether a string is a valid deterministic import ID suffix (`x` + 25 Base32 chars).
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidImportSuffix(value) {
  return typeof value === 'string' && IMPORT_SUFFIX_PATTERN.test(value);
}

/**
 * Build canonical relationship ID `rel_<guestIdA>__<guestIdB>` with `guestIdA < guestIdB`.
 * @param {string} guestId1
 * @param {string} guestId2
 * @returns {string}
 */
export function buildRelationshipId(guestId1, guestId2) {
  if (!isValidEntityId(guestId1, ID_PREFIX.GUEST) || !isValidEntityId(guestId2, ID_PREFIX.GUEST)) {
    throw new InputValidationError('Relationship endpoints must be valid guest IDs (gst_...).');
  }
  if (guestId1 === guestId2) {
    throw new InputValidationError('A relationship must connect two distinct guests.');
  }
  const [guestIdA, guestIdB] = guestId1 < guestId2 ? [guestId1, guestId2] : [guestId2, guestId1];
  return `${ID_PREFIX.RELATIONSHIP}_${guestIdA}__${guestIdB}`;
}

/**
 * Parse a relationship ID into `{ guestIdA, guestIdB }`, or null if invalid.
 * @param {unknown} relationshipId
 * @returns {{ guestIdA: string, guestIdB: string } | null}
 */
export function parseRelationshipId(relationshipId) {
  if (typeof relationshipId !== 'string' || !relationshipId.startsWith(`${ID_PREFIX.RELATIONSHIP}_`)) {
    return null;
  }
  const body = relationshipId.slice(ID_PREFIX.RELATIONSHIP.length + 1);
  const parts = body.split('__');
  if (parts.length !== 2) {
    return null;
  }
  const [guestIdA, guestIdB] = parts;
  if (
    !isValidEntityId(guestIdA, ID_PREFIX.GUEST) ||
    !isValidEntityId(guestIdB, ID_PREFIX.GUEST) ||
    guestIdA >= guestIdB
  ) {
    return null;
  }
  return { guestIdA, guestIdB };
}

/**
 * Derive deterministic plan ID `pln_<jobULID>` from a ULID-based job ID `job_<jobULID>`.
 * @param {string} jobId
 * @returns {string}
 */
export function derivePlanIdFromJobId(jobId) {
  if (typeof jobId !== 'string' || !jobId.startsWith(`${ID_PREFIX.JOB}_`)) {
    throw new InputValidationError('derivePlanIdFromJobId requires a valid job_<ULID>.');
  }
  const suffix = jobId.slice(ID_PREFIX.JOB.length + 1);
  if (!isValidUlid(suffix)) {
    throw new InputValidationError('derivePlanIdFromJobId requires a job ID with a valid ULID suffix.');
  }
  return `${ID_PREFIX.PLAN}_${suffix}`;
}

/**
 * Parse an entity ID into `{ prefix, suffix }` or return null if invalid.
 * @param {unknown} id
 * @returns {{ prefix: string, suffix: string } | null}
 */
export function parseEntityId(id) {
  if (typeof id !== 'string') {
    return null;
  }
  const sepIndex = id.indexOf('_');
  if (sepIndex <= 0) {
    return null;
  }
  const prefix = id.slice(0, sepIndex);
  const suffix = id.slice(sepIndex + 1);
  if (!ENUM_VALUE_SETS.ID_PREFIX.has(prefix)) {
    return null;
  }
  if (prefix === ID_PREFIX.RELATIONSHIP) {
    return parseRelationshipId(id) ? { prefix, suffix } : null;
  }
  if (isValidUlid(suffix)) {
    return { prefix, suffix };
  }
  if (
    (prefix === ID_PREFIX.FAMILY || prefix === ID_PREFIX.GUEST || prefix === ID_PREFIX.TABLE) &&
    isValidImportSuffix(suffix)
  ) {
    return { prefix, suffix };
  }
  return null;
}

/**
 * Validate whether an ID is well-formed (and optionally matches `expectedPrefix`).
 * @param {unknown} id
 * @param {string} [expectedPrefix]
 * @returns {boolean}
 */
export function isValidEntityId(id, expectedPrefix) {
  const parsed = parseEntityId(id);
  if (!parsed) {
    return false;
  }
  if (expectedPrefix !== undefined && parsed.prefix !== expectedPrefix) {
    return false;
  }
  return true;
}
