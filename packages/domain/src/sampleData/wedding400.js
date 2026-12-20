import {
  DOMAIN_LIMITS,
  ENTITY_TYPE,
  EVENT_STATUS,
  FAMILY_SIDE,
  FRIEND_PRIORITY,
  ID_PREFIX,
  RELATION_TYPE,
  RSVP_STATUS,
  TABLE_SHAPE,
  TABLE_ZONE,
  VIP_TIER,
} from '../enums.js';
import { InputValidationError, InternalInvariantError } from '../errors.js';
import { buildRelationshipId, generateId, generateImportId } from '../ids.js';
import {
  createFamily,
  createGuest,
  createRelationship,
  createTable,
  createWeddingEvent,
} from '../models/index.js';
import { canonicalizeSnapshot } from '../canonicalize.js';
import { validateEventSnapshot } from '../inputValidity.js';
import { computeEventCapacitySummary, computeGuestDemandSummary } from '../utils.js';

const DEFAULT_SAMPLE_SEED = 20261218;
const SAMPLE_EPOCH_MS = Date.UTC(2026, 11, 18, 0, 0, 0);

const FAMILY_SURNAMES = [
  'Sharma', 'Verma', 'Kapoor', 'Malhotra', 'Mehta', 'Patel', 'Gupta', 'Agarwal',
  'Joshi', 'Kulkarni', 'Desai', 'Nair', 'Menon', 'Iyer', 'Iyengar', 'Reddy',
  'Rao', 'Chopra', 'Khanna', 'Bhatia', 'Sethi', 'Arora', 'Bansal', 'Singhal',
  'Chatterjee', 'Banerjee', 'Mukherjee', 'Sen', 'Bose', 'Das', 'Dutta', 'Ghosh',
  'Rathore', 'Chauhan', 'Rajput', 'Solanki', 'Gill', 'Sandhu', 'Dhillon', 'Bedi',
  'Thakur', 'Tiwari', 'Mishra', 'Pandey', 'Dubey', 'Saxena', 'Srivastava', 'Shukla',
  'Kaur', 'Ahluwalia', 'Sodhi', 'Bajaj', 'Goel', 'Mittal', 'Garg', 'Jindal',
  'Kapur', 'Talwar', 'Anand', 'Oberoi', 'Kohli', 'Tandon', 'Nanda', 'Mehra',
  'Bhargava', 'Choudhary', 'Khandelwal', 'Purohit',
];

const FIRST_NAMES_A = [
  'Aarav', 'Vivaan', 'Aditya', 'Vihaan', 'Arjun', 'Sai', 'Reyansh', 'Ayaan',
  'Krishna', 'Ishaan', 'Shaurya', 'Atharv', 'Kabir', 'Rohan', 'Karan', 'Dev',
  'Nikhil', 'Siddharth', 'Vikram', 'Rajesh', 'Suresh', 'Mahesh', 'Ramesh', 'Dinesh',
  'Harish', 'Prakash', 'Anil', 'Ashok', 'Mohan', 'Gopal', 'Harsh', 'Pranav',
];

const FIRST_NAMES_B = [
  'Aanya', 'Diya', 'Ananya', 'Saanvi', 'Pari', 'Myra', 'Ira', 'Meera',
  'Kavya', 'Nisha', 'Priya', 'Pooja', 'Neha', 'Riya', 'Shreya', 'Aditi',
  'Sunita', 'Anita', 'Rekha', 'Geeta', 'Kamla', 'Savita', 'Usha', 'Pushpa',
  'Lakshmi', 'Radha', 'Smita', 'Vandana', 'Kiran', 'Seema', 'Archana', 'Divya',
];

const FAMILY_COLORS = [
  '#4F46E5', '#0D9488', '#D97706', '#DC2626', '#7C3AED', '#2563EB',
  '#059669', '#DB2777', '#EA580C', '#0284C7', '#65A30D', '#9333EA',
];

const DIETARY_OPTIONS = ['', '', '', 'Vegetarian', 'Jain', 'Vegan', 'No Nuts', 'Gluten-Free'];

/**
 * Hash a numeric or string seed deterministically into an unsigned 32-bit integer.
 * @param {number|string} seed
 * @returns {number}
 */
function normalizeSeed(seed) {
  if (typeof seed === 'number') {
    if (!Number.isFinite(seed)) {
      throw new InputValidationError('Sample wedding seed must be a finite number or non-empty string.');
    }
    return (Math.trunc(seed) >>> 0) || 1;
  }
  if (typeof seed === 'string' && seed.trim().length > 0) {
    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) || 1;
  }
  throw new InputValidationError('Sample wedding seed must be a finite number or non-empty string.');
}

/**
 * Create a deterministic Mulberry32 PRNG.
 * @param {number} initialSeed
 * @returns {() => number}
 */
function createMulberry32(initialSeed) {
  let state = initialSeed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Shuffle an array copy deterministically with Fisher-Yates.
 * @template T
 * @param {Array<T>} arr
 * @param {() => number} nextRand
 * @returns {Array<T>}
 */
function shuffle(arr, nextRand) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

/**
 * @param {() => number} nextRand
 * @param {number} count
 * @returns {Uint8Array}
 */
function randomBytesFromPrng(nextRand, count) {
  const bytes = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    bytes[i] = Math.floor(nextRand() * 256);
  }
  return bytes;
}

/**
 * @param {() => number} nextRand
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function randInt(nextRand, min, max) {
  return min + Math.floor(nextRand() * (max - min + 1));
}

/**
 * Generate a deterministic, valid, realistic South Asian wedding snapshot (`FR-15`).
 * Defaults to 400 confirmed guests, 24 pending, 16 declined, and 48 tables across
 * WARM / NEUTRAL / DRAFT_PRONE zones, with wheelchair + warm overlap and warm demand > supply.
 *
 * @param {{
 *   seed?: number|string,
 *   confirmedGuests?: number,
 *   pendingGuests?: number,
 *   declinedGuests?: number,
 *   tableCount?: number,
 *   ownerId?: string,
 *   eventName?: string,
 *   eventDate?: string,
 *   venueName?: string
 * }} [options]
 * @returns {{
 *   seed: number|string,
 *   event: import('../models/weddingEvent.js').WeddingEvent,
 *   families: Array<import('../models/family.js').Family>,
 *   guests: Array<import('../models/guest.js').Guest>,
 *   tables: Array<import('../models/table.js').Table>,
 *   relationships: Array<import('../models/relationship.js').Relationship>,
 *   summary: {
 *     capacity: ReturnType<typeof computeEventCapacitySummary>,
 *     demand: ReturnType<typeof computeGuestDemandSummary>,
 *     familyCount: number,
 *     soloGuestCount: number,
 *     conflictCount: number,
 *     friendCount: number
 *   }
 * }}
 */
export function generateSampleWedding(options = {}) {
  const {
    seed = DEFAULT_SAMPLE_SEED,
    confirmedGuests = 400,
    pendingGuests = 24,
    declinedGuests = 16,
    tableCount = 48,
    ownerId = 'usr_sample_planner',
    eventName,
    eventDate = '2026-12-20',
    venueName = 'Grand Winter Palace, Jaipur',
  } = options;

  const numericSeed = normalizeSeed(seed);
  if (!Number.isInteger(confirmedGuests) || confirmedGuests < 0) {
    throw new InputValidationError('confirmedGuests must be a non-negative integer.');
  }
  if (!Number.isInteger(pendingGuests) || pendingGuests < 0) {
    throw new InputValidationError('pendingGuests must be a non-negative integer.');
  }
  if (!Number.isInteger(declinedGuests) || declinedGuests < 0) {
    throw new InputValidationError('declinedGuests must be a non-negative integer.');
  }
  const totalGuests = confirmedGuests + pendingGuests + declinedGuests;
  if (totalGuests > DOMAIN_LIMITS.MAX_GUESTS_PER_EVENT) {
    throw new InputValidationError(
      `Total guests (${totalGuests}) exceeds maximum ${DOMAIN_LIMITS.MAX_GUESTS_PER_EVENT}.`,
    );
  }
  if (!Number.isInteger(tableCount) || tableCount < 1 || tableCount > DOMAIN_LIMITS.MAX_TABLES_PER_EVENT) {
    throw new InputValidationError(
      `tableCount must be an integer between 1 and ${DOMAIN_LIMITS.MAX_TABLES_PER_EVENT}.`,
    );
  }
  if (typeof ownerId !== 'string' || ownerId.trim().length === 0) {
    throw new InputValidationError('ownerId must be a non-empty string.');
  }

  const nextRand = createMulberry32(numericSeed);
  const createdAt = new Date(SAMPLE_EPOCH_MS + (numericSeed % 86_400) * 1000).toISOString();
  const eventId = generateId(ID_PREFIX.EVENT, {
    timestampMs: SAMPLE_EPOCH_MS,
    randomBytes: randomBytesFromPrng(nextRand, 10),
  });

  // 1. Build tables across WARM / NEUTRAL / DRAFT_PRONE zones.
  const warmTableCount = Math.max(1, Math.round(tableCount * 0.29));
  const draftTableCount = tableCount >= 3 ? Math.max(1, Math.round(tableCount * 0.25)) : 0;
  const neutralTableCount = Math.max(0, tableCount - warmTableCount - draftTableCount);

  const zonePool = [
    ...Array(warmTableCount).fill(TABLE_ZONE.WARM),
    ...Array(neutralTableCount).fill(TABLE_ZONE.NEUTRAL),
    ...Array(draftTableCount).fill(TABLE_ZONE.DRAFT_PRONE),
  ];

  // Ensure capacity covers confirmed demand + comfortable slack and stays <= 30/table.
  const minSeatsPerTable = Math.max(
    8,
    Math.ceil((confirmedGuests * 1.13) / tableCount),
  );
  if (minSeatsPerTable > DOMAIN_LIMITS.TABLE_MAX_CAPACITY) {
    throw new InputValidationError(
      `Cannot fit ${confirmedGuests} confirmed guests into ${tableCount} tables (max capacity ${DOMAIN_LIMITS.TABLE_MAX_CAPACITY}/table).`,
    );
  }

  const tables = [];
  const cols = Math.max(1, Math.ceil(Math.sqrt(tableCount * 1.3)));

  for (let i = 0; i < tableCount; i++) {
    const zone = zonePool[i];
    let capacity;
    if (minSeatsPerTable > 10) {
      capacity = Math.min(DOMAIN_LIMITS.TABLE_MAX_CAPACITY, minSeatsPerTable + (nextRand() < 0.35 ? 1 : 0));
    } else if (i === 0 && zone === TABLE_ZONE.WARM && tableCount >= 12) {
      capacity = 12;
    } else {
      const roll = nextRand();
      capacity = roll < 0.28 ? 8 : roll < 0.85 ? 10 : 12;
      if (capacity < minSeatsPerTable) capacity = minSeatsPerTable;
    }

    let wheelchairSlots;
    if (zone === TABLE_ZONE.WARM) {
      wheelchairSlots = i < Math.ceil(warmTableCount * 0.65) ? (nextRand() < 0.45 ? 2 : 1) : 0;
    } else if (zone === TABLE_ZONE.NEUTRAL) {
      wheelchairSlots = nextRand() < 0.45 ? (nextRand() < 0.35 ? 2 : 1) : 0;
    } else {
      wheelchairSlots = nextRand() < 0.3 ? 1 : 0;
    }
    wheelchairSlots = Math.min(wheelchairSlots, Math.max(0, capacity - 2));

    let shape = TABLE_SHAPE.ROUND;
    if (i === 0 && zone === TABLE_ZONE.WARM) {
      shape = TABLE_SHAPE.HEAD;
    } else if (capacity >= 12 || nextRand() < 0.22) {
      shape = TABLE_SHAPE.RECTANGLE;
    }

    const num = String(i + 1).padStart(2, '0');
    const externalId = `tbl_${num}`;
    tables.push(
      createTable({
        id: generateImportId(eventId, ENTITY_TYPE.TABLE, externalId),
        eventId,
        label: i === 0 && shape === TABLE_SHAPE.HEAD ? `Table ${num} (Head)` : `Table ${num}`,
        capacity,
        wheelchairSlots,
        zone,
        shape,
        positionX: (i % cols) * 180 + 80,
        positionY: Math.floor(i / cols) * 180 + 80,
        externalId,
        createdAt,
        updatedAt: createdAt,
      }),
    );
  }

  const capacitySummary = computeEventCapacitySummary(tables);

  // 2. Build families + solo guests.
  const allFirstNames = shuffle([...FIRST_NAMES_A, ...FIRST_NAMES_B], nextRand);
  const shuffledSurnames = shuffle(FAMILY_SURNAMES, nextRand);
  const sides = [FAMILY_SIDE.BRIDE, FAMILY_SIDE.GROOM, FAMILY_SIDE.MUTUAL, FAMILY_SIDE.OTHER];

  const targetSoloConfirmed = confirmedGuests >= 80 ? Math.max(12, Math.round(confirmedGuests * 0.055)) : Math.floor(confirmedGuests * 0.1);
  const targetFamilyConfirmed = confirmedGuests - targetSoloConfirmed;

  const families = [];
  const guests = [];
  let guestCounter = 0;

  /**
   * @param {{
   *   familyId: string|null,
   *   lastName: string,
   *   rsvpStatus: string,
   *   requiresWheelchair: boolean,
   *   requiresWarmSeating: boolean,
   *   preferredZone: string|null,
   *   vipTier?: string
   * }} spec
   */
  function pushGuest(spec) {
    guestCounter += 1;
    const externalId = `gst_${String(guestCounter).padStart(4, '0')}`;
    const firstName = allFirstNames[(guestCounter + randInt(nextRand, 0, 7)) % allFirstNames.length];
    const dietaryNotes = DIETARY_OPTIONS[randInt(nextRand, 0, DIETARY_OPTIONS.length - 1)];
    const guest = createGuest({
      id: generateImportId(eventId, ENTITY_TYPE.GUEST, externalId),
      eventId,
      firstName,
      lastName: spec.lastName,
      familyId: spec.familyId,
      rsvpStatus: spec.rsvpStatus,
      requiresWheelchair: spec.requiresWheelchair,
      requiresWarmSeating: spec.requiresWarmSeating,
      preferredZone: spec.preferredZone,
      vipTier: spec.vipTier ?? VIP_TIER.NONE,
      dietaryNotes,
      externalId,
      createdAt,
      updatedAt: createdAt,
    });
    guests.push(guest);
    return guest;
  }

  // Create confirmed families until targetFamilyConfirmed is filled.
  let remainingFamilyConfirmed = targetFamilyConfirmed;
  let familyIndex = 0;
  const confirmedByFamily = new Map();

  while (remainingFamilyConfirmed > 0) {
    familyIndex += 1;
    const rawSize = randInt(nextRand, 3, 9);
    const size = remainingFamilyConfirmed <= 4 ? remainingFamilyConfirmed : Math.min(rawSize, remainingFamilyConfirmed);
    remainingFamilyConfirmed -= size;

    const surname = shuffledSurnames[(familyIndex - 1) % shuffledSurnames.length];
    const suffixNum = Math.floor((familyIndex - 1) / shuffledSurnames.length) + 1;
    const famDisplayName = suffixNum > 1 ? `${surname} Family ${suffixNum}` : `${surname} Family`;
    const externalId = `fam_${String(familyIndex).padStart(3, '0')}`;
    const side = sides[familyIndex % sides.length];
    const family = createFamily({
      id: generateImportId(eventId, ENTITY_TYPE.FAMILY, externalId),
      eventId,
      name: famDisplayName,
      side,
      colorTag: FAMILY_COLORS[(familyIndex - 1) % FAMILY_COLORS.length],
      externalId,
      createdAt,
      updatedAt: createdAt,
    });
    families.push(family);

    const members = [];
    for (let m = 0; m < size; m++) {
      const isHead = familyIndex <= 2 && m < 2;
      const guest = pushGuest({
        familyId: family.id,
        lastName: surname,
        rsvpStatus: RSVP_STATUS.CONFIRMED,
        requiresWheelchair: false,
        requiresWarmSeating: false,
        preferredZone: null,
        vipTier: isHead ? VIP_TIER.HEAD_TABLE : familyIndex <= 6 && m === 0 ? VIP_TIER.VIP : VIP_TIER.NONE,
      });
      members.push(guest);
    }
    confirmedByFamily.set(family.id, members);
  }

  // Add solo confirmed guests (friends / colleagues without familyId).
  const soloGuests = [];
  for (let s = 0; s < targetSoloConfirmed; s++) {
    const surname = shuffledSurnames[(familyIndex + s) % shuffledSurnames.length];
    const guest = pushGuest({
      familyId: null,
      lastName: surname,
      rsvpStatus: RSVP_STATUS.CONFIRMED,
      requiresWheelchair: false,
      requiresWarmSeating: false,
      preferredZone: nextRand() < 0.45 ? TABLE_ZONE.WARM : TABLE_ZONE.NEUTRAL,
    });
    soloGuests.push(guest);
  }

  // Assign realistic wheelchair, warm-seating, and warm-preference flags to confirmed guests,
  // bounded safely inside table capacities so the default dataset is feasible and realistic.
  const confirmedList = guests.filter((g) => g.rsvpStatus === RSVP_STATUS.CONFIRMED);
  const shuffledConfirmed = shuffle(confirmedList, nextRand);

  const maxWarmSafe = Math.max(0, Math.floor(capacitySummary.warmCapacity * 0.55));
  const maxWcSafe = Math.max(0, Math.floor(capacitySummary.totalWheelchairSlots * 0.65));
  const maxOverlapSafe = Math.max(0, Math.floor(capacitySummary.warmWheelchairSlots * 0.55));

  const targetWarm = Math.min(maxWarmSafe, Math.round(confirmedGuests * 0.14));
  const targetWheelchair = Math.min(maxWcSafe, Math.round(confirmedGuests * 0.04));
  const targetOverlap = Math.min(targetWarm, targetWheelchair, maxOverlapSafe, Math.max(1, Math.round(targetWheelchair * 0.38)));

  for (let i = 0; i < shuffledConfirmed.length; i++) {
    const guest = shuffledConfirmed[i];
    if (i < targetOverlap) {
      guest.requiresWheelchair = true;
      guest.requiresWarmSeating = true;
      guest.preferredZone = TABLE_ZONE.WARM;
    } else if (i < targetWheelchair) {
      guest.requiresWheelchair = true;
      guest.preferredZone = nextRand() < 0.5 ? TABLE_ZONE.WARM : TABLE_ZONE.NEUTRAL;
    } else if (i < targetWheelchair + (targetWarm - targetOverlap)) {
      guest.requiresWarmSeating = true;
      guest.preferredZone = TABLE_ZONE.WARM;
    } else {
      // Many non-warm guests also prefer WARM tables ("everyone wants the same warm tables").
      const prefRoll = nextRand();
      if (prefRoll < 0.46) {
        guest.preferredZone = TABLE_ZONE.WARM;
      } else if (prefRoll < 0.68) {
        guest.preferredZone = TABLE_ZONE.NEUTRAL;
      } else {
        guest.preferredZone = null;
      }
    }
  }

  // Add pending families (at least two 4-member pending families when pendingGuests >= 8 for AC-06).
  let remainingPending = pendingGuests;
  while (remainingPending > 0) {
    const groupSize = remainingPending >= 4 ? 4 : remainingPending;
    remainingPending -= groupSize;
    familyIndex += 1;
    const surname = shuffledSurnames[(familyIndex - 1) % shuffledSurnames.length];
    const suffixNum = Math.floor((familyIndex - 1) / shuffledSurnames.length) + 1;
    const externalId = `fam_${String(familyIndex).padStart(3, '0')}`;
    const family = createFamily({
      id: generateImportId(eventId, ENTITY_TYPE.FAMILY, externalId),
      eventId,
      name: suffixNum > 1 ? `${surname} Family ${suffixNum}` : `${surname} Family`,
      side: sides[familyIndex % sides.length],
      colorTag: FAMILY_COLORS[(familyIndex - 1) % FAMILY_COLORS.length],
      externalId,
      createdAt,
      updatedAt: createdAt,
    });
    families.push(family);

    for (let m = 0; m < groupSize; m++) {
      pushGuest({
        familyId: family.id,
        lastName: surname,
        rsvpStatus: RSVP_STATUS.PENDING,
        requiresWheelchair: m === 0 && groupSize >= 4 && nextRand() < 0.4,
        requiresWarmSeating: m === groupSize - 1 && nextRand() < 0.5,
        preferredZone: TABLE_ZONE.WARM,
      });
    }
  }

  // Add declined guests across existing families or as solo declined guests.
  for (let d = 0; d < declinedGuests; d++) {
    const fam = families.length > 0 && d % 3 !== 2 ? families[d % families.length] : null;
    const surname = fam ? fam.name.replace(/ Family.*$/, '') : shuffledSurnames[(familyIndex + d) % shuffledSurnames.length];
    pushGuest({
      familyId: fam ? fam.id : null,
      lastName: surname,
      rsvpStatus: RSVP_STATUS.DECLINED,
      requiresWheelchair: false,
      requiresWarmSeating: false,
      preferredZone: null,
    });
  }

  // 3. Build conflict and cross-family friend relationships.
  const relationships = [];
  const usedPairs = new Set();

  /**
   * @param {string} id1
   * @param {string} id2
   * @param {'CONFLICT'|'FRIEND'} type
   * @param {1|2|3|null} priority
   * @param {string} notes
   * @returns {boolean}
   */
  function tryAddRelationship(id1, id2, type, priority, notes) {
    if (!id1 || !id2 || id1 === id2) return false;
    const [a, b] = id1 < id2 ? [id1, id2] : [id2, id1];
    const key = `${a}__${b}`;
    if (usedPairs.has(key)) return false;
    usedPairs.add(key);
    relationships.push(
      createRelationship({
        id: buildRelationshipId(a, b),
        eventId,
        guestIdA: a,
        guestIdB: b,
        type,
        priority,
        notes,
        createdAt,
      }),
    );
    return true;
  }

  const targetConflicts = confirmedGuests >= 100
    ? Math.min(48 + randInt(nextRand, 0, 8), Math.floor(confirmedGuests * 0.14))
    : Math.floor(confirmedGuests * 0.1);
  const targetFriends = confirmedGuests >= 100
    ? Math.min(78 + randInt(nextRand, 0, 14), Math.floor(confirmedGuests * 0.25))
    : Math.floor(confirmedGuests * 0.15);

  let conflictCount = 0;

  // Add a couple of small 3-guest conflict triangles (safely below tableCount).
  const cliqueCount = tableCount >= 6 && confirmedList.length >= 9 ? Math.min(3, Math.floor(targetConflicts / 6)) : 0;
  for (let c = 0; c < cliqueCount && conflictCount + 3 <= targetConflicts; c++) {
    const base = c * 17;
    const g1 = shuffledConfirmed[(base + 1) % shuffledConfirmed.length];
    const g2 = shuffledConfirmed[(base + 5) % shuffledConfirmed.length];
    const g3 = shuffledConfirmed[(base + 9) % shuffledConfirmed.length];
    if (tryAddRelationship(g1.id, g2.id, RELATION_TYPE.CONFLICT, null, 'Avoid seating together')) conflictCount++;
    if (tryAddRelationship(g2.id, g3.id, RELATION_TYPE.CONFLICT, null, 'Avoid seating together')) conflictCount++;
    if (tryAddRelationship(g1.id, g3.id, RELATION_TYPE.CONFLICT, null, 'Avoid seating together')) conflictCount++;
  }

  // Add a couple of intra-family conflicts ("those two uncles").
  const famEntries = [...confirmedByFamily.values()].filter((m) => m.length >= 3);
  for (let i = 0; i < Math.min(3, famEntries.length) && conflictCount < targetConflicts; i++) {
    const members = famEntries[i];
    if (tryAddRelationship(members[0].id, members[1].id, RELATION_TYPE.CONFLICT, null, 'Intra-family uncle rivalry')) {
      conflictCount++;
    }
  }

  // Fill remaining conflicts across confirmed guests (keep max degree <= 3 so feasibility holds cleanly).
  const conflictDegree = new Map();
  let attempts = 0;
  while (conflictCount < targetConflicts && attempts < targetConflicts * 20 && shuffledConfirmed.length >= 2) {
    attempts++;
    const g1 = shuffledConfirmed[randInt(nextRand, 0, shuffledConfirmed.length - 1)];
    const g2 = shuffledConfirmed[randInt(nextRand, 0, shuffledConfirmed.length - 1)];
    if (g1.id === g2.id) continue;
    if ((conflictDegree.get(g1.id) ?? 0) >= 3 || (conflictDegree.get(g2.id) ?? 0) >= 3) continue;
    if (g1.requiresWarmSeating && g2.requiresWarmSeating && warmTableCount <= 3) continue;
    if (tryAddRelationship(g1.id, g2.id, RELATION_TYPE.CONFLICT, null, 'Keep at separate tables')) {
      conflictCount++;
      conflictDegree.set(g1.id, (conflictDegree.get(g1.id) ?? 0) + 1);
      conflictDegree.set(g2.id, (conflictDegree.get(g2.id) ?? 0) + 1);
    }
  }

  // Add cross-family friend links (SP-02 excludes same-family edges, so sample across different families / solo guests).
  let friendCount = 0;
  const priorities = [FRIEND_PRIORITY.NORMAL, FRIEND_PRIORITY.HIGH, FRIEND_PRIORITY.VERY_HIGH];
  attempts = 0;
  while (friendCount < targetFriends && attempts < targetFriends * 20 && shuffledConfirmed.length >= 2) {
    attempts++;
    const g1 = shuffledConfirmed[randInt(nextRand, 0, shuffledConfirmed.length - 1)];
    const g2 = shuffledConfirmed[randInt(nextRand, 0, shuffledConfirmed.length - 1)];
    if (g1.id === g2.id) continue;
    if (g1.familyId && g1.familyId === g2.familyId) continue;
    const priority = priorities[randInt(nextRand, 0, priorities.length - 1)];
    if (tryAddRelationship(g1.id, g2.id, RELATION_TYPE.FRIEND, priority, 'Close friends')) {
      friendCount++;
    }
  }

  const event = createWeddingEvent({
    id: eventId,
    ownerId,
    name: eventName ?? `Winter Shaadi Sample (${confirmedGuests} Guests, Seed ${seed})`,
    eventDate,
    venueName,
    defaultTableCapacity: 10,
    status: EVENT_STATUS.ACTIVE,
    dataVersion: 1,
    planCounter: 0,
    optimizerDefaults: {
      seed: numericSeed,
    },
    createdAt,
    updatedAt: createdAt,
  });

  const canonical = canonicalizeSnapshot({
    event,
    families,
    guests,
    tables,
    relationships,
  });

  const validation = validateEventSnapshot(canonical);
  if (!validation.valid) {
    throw new InternalInvariantError(
      'Generated sample wedding failed IV validation.',
      validation.errors,
    );
  }

  const demandSummary = computeGuestDemandSummary(canonical.guests);

  return {
    seed,
    ...canonical,
    summary: {
      capacity: capacitySummary,
      demand: demandSummary,
      familyCount: canonical.families.length,
      soloGuestCount: soloGuests.length,
      conflictCount,
      friendCount,
    },
  };
}
