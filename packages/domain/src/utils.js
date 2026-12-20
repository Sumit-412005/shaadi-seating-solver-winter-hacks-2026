import {
  ACTIVATABLE_PLAN_STATUSES,
  RELATION_TYPE,
  RSVP_STATUS,
  TABLE_ZONE,
  TERMINAL_JOB_STATUSES,
} from './enums.js';
import { compareIds } from './canonicalize.js';

/**
 * Filter confirmed guests, preserving sorted order.
 * @param {Array<import('./models/guest.js').Guest>} guests
 * @returns {Array<import('./models/guest.js').Guest>}
 */
export function getConfirmedGuests(guests = []) {
  return guests.filter((g) => g.rsvpStatus === RSVP_STATUS.CONFIRMED);
}

/**
 * Format full display name of a guest.
 * @param {{ firstName: string, lastName?: string }} guest
 * @returns {string}
 */
export function getGuestFullName(guest) {
  const first = (guest?.firstName ?? '').trim();
  const last = (guest?.lastName ?? '').trim();
  return last ? `${first} ${last}` : first;
}

/**
 * Group guests by `familyId` into a Map whose member arrays are sorted by guest ID.
 * Solo guests (`familyId === null`) are omitted from family groups and returned separately.
 * @param {Array<import('./models/guest.js').Guest>} guests
 * @returns {{ byFamilyId: Map<string, Array<import('./models/guest.js').Guest>>, soloGuests: Array<import('./models/guest.js').Guest> }}
 */
export function groupGuestsByFamily(guests = []) {
  const byFamilyId = new Map();
  const soloGuests = [];

  const sorted = [...guests].sort((a, b) => compareIds(a.id ?? '', b.id ?? ''));
  for (const guest of sorted) {
    if (guest.familyId) {
      let members = byFamilyId.get(guest.familyId);
      if (!members) {
        members = [];
        byFamilyId.set(guest.familyId, members);
      }
      members.push(guest);
    } else {
      soloGuests.push(guest);
    }
  }

  return { byFamilyId, soloGuests };
}

/**
 * Build fast adjacency indexes for conflict and friend relationships.
 * @param {Array<import('./models/relationship.js').Relationship>} relationships
 * @returns {{
 *   conflictsByGuest: Map<string, Set<string>>,
 *   friendsByGuest: Map<string, Map<string, number>>,
 *   pairMap: Map<string, import('./models/relationship.js').Relationship>
 * }}
 */
export function buildRelationshipIndexes(relationships = []) {
  const conflictsByGuest = new Map();
  const friendsByGuest = new Map();
  const pairMap = new Map();

  for (const rel of relationships) {
    const a = rel.guestIdA;
    const b = rel.guestIdB;
    const pairKey = a < b ? `${a}__${b}` : `${b}__${a}`;
    pairMap.set(pairKey, rel);

    if (rel.type === RELATION_TYPE.CONFLICT) {
      if (!conflictsByGuest.has(a)) conflictsByGuest.set(a, new Set());
      if (!conflictsByGuest.has(b)) conflictsByGuest.set(b, new Set());
      conflictsByGuest.get(a).add(b);
      conflictsByGuest.get(b).add(a);
    } else if (rel.type === RELATION_TYPE.FRIEND) {
      if (!friendsByGuest.has(a)) friendsByGuest.set(a, new Map());
      if (!friendsByGuest.has(b)) friendsByGuest.set(b, new Map());
      const weight = rel.priority ?? 1;
      friendsByGuest.get(a).set(b, weight);
      friendsByGuest.get(b).set(a, weight);
    }
  }

  return { conflictsByGuest, friendsByGuest, pairMap };
}

/**
 * Summarize table capacity and wheelchair slot supply across zones.
 * @param {Array<import('./models/table.js').Table>} tables
 * @returns {{
 *   totalTables: number,
 *   warmTables: number,
 *   neutralTables: number,
 *   draftProneTables: number,
 *   wheelchairTables: number,
 *   totalCapacity: number,
 *   warmCapacity: number,
 *   nonWarmCapacity: number,
 *   totalWheelchairSlots: number,
 *   warmWheelchairSlots: number,
 *   nonWarmWheelchairSlots: number
 * }}
 */
export function computeEventCapacitySummary(tables = []) {
  let warmTables = 0;
  let neutralTables = 0;
  let draftProneTables = 0;
  let wheelchairTables = 0;
  let totalCapacity = 0;
  let warmCapacity = 0;
  let nonWarmCapacity = 0;
  let totalWheelchairSlots = 0;
  let warmWheelchairSlots = 0;
  let nonWarmWheelchairSlots = 0;

  for (const table of tables) {
    const cap = table.capacity ?? 0;
    const wc = table.wheelchairSlots ?? 0;
    totalCapacity += cap;
    totalWheelchairSlots += wc;
    if (wc > 0) {
      wheelchairTables += 1;
    }

    if (table.zone === TABLE_ZONE.WARM) {
      warmTables += 1;
      warmCapacity += cap;
      warmWheelchairSlots += wc;
    } else {
      if (table.zone === TABLE_ZONE.NEUTRAL) {
        neutralTables += 1;
      } else if (table.zone === TABLE_ZONE.DRAFT_PRONE) {
        draftProneTables += 1;
      }
      nonWarmCapacity += cap;
      nonWarmWheelchairSlots += wc;
    }
  }

  return {
    totalTables: tables.length,
    warmTables,
    neutralTables,
    draftProneTables,
    wheelchairTables,
    totalCapacity,
    warmCapacity,
    nonWarmCapacity,
    totalWheelchairSlots,
    warmWheelchairSlots,
    nonWarmWheelchairSlots,
  };
}

/**
 * Summarize guest RSVP and seating requirement counts.
 * @param {Array<import('./models/guest.js').Guest>} guests
 * @returns {{
 *   totalGuests: number,
 *   confirmedCount: number,
 *   pendingCount: number,
 *   declinedCount: number,
 *   confirmedWheelchair: number,
 *   confirmedWarm: number,
 *   confirmedWheelchairAndWarm: number,
 *   confirmedWheelchairOnly: number,
 *   confirmedWarmPreference: number,
 *   pendingWheelchair: number,
 *   pendingWarm: number
 * }}
 */
export function computeGuestDemandSummary(guests = []) {
  let confirmedCount = 0;
  let pendingCount = 0;
  let declinedCount = 0;
  let confirmedWheelchair = 0;
  let confirmedWarm = 0;
  let confirmedWheelchairAndWarm = 0;
  let confirmedWheelchairOnly = 0;
  let confirmedWarmPreference = 0;
  let pendingWheelchair = 0;
  let pendingWarm = 0;

  for (const guest of guests) {
    if (guest.rsvpStatus === RSVP_STATUS.CONFIRMED) {
      confirmedCount += 1;
      if (guest.requiresWheelchair) confirmedWheelchair += 1;
      if (guest.requiresWarmSeating) confirmedWarm += 1;
      if (guest.requiresWheelchair && guest.requiresWarmSeating) {
        confirmedWheelchairAndWarm += 1;
      } else if (guest.requiresWheelchair) {
        confirmedWheelchairOnly += 1;
      }
      if (!guest.requiresWarmSeating && guest.preferredZone === TABLE_ZONE.WARM) {
        confirmedWarmPreference += 1;
      }
    } else if (guest.rsvpStatus === RSVP_STATUS.PENDING) {
      pendingCount += 1;
      if (guest.requiresWheelchair) pendingWheelchair += 1;
      if (guest.requiresWarmSeating) pendingWarm += 1;
    } else if (guest.rsvpStatus === RSVP_STATUS.DECLINED) {
      declinedCount += 1;
    }
  }

  return {
    totalGuests: guests.length,
    confirmedCount,
    pendingCount,
    declinedCount,
    confirmedWheelchair,
    confirmedWarm,
    confirmedWheelchairAndWarm,
    confirmedWheelchairOnly,
    confirmedWarmPreference,
    pendingWheelchair,
    pendingWarm,
  };
}

/**
 * Determine whether a plan is stale relative to the event's current `dataVersion` (`ADR-010`).
 * @param {{ inputDataVersion: number }} plan
 * @param {{ dataVersion: number }} event
 * @returns {boolean}
 */
export function isPlanStale(plan, event) {
  return Boolean(plan && event && plan.inputDataVersion < event.dataVersion);
}

/**
 * Determine whether a plan's status allows activation (`DRAFT` or `ARCHIVED`).
 * @param {{ status: string }} plan
 * @returns {boolean}
 */
export function isPlanActivatable(plan) {
  return Boolean(plan && ACTIVATABLE_PLAN_STATUSES.has(plan.status));
}

/**
 * Determine whether an optimization job status is terminal.
 * @param {string} status
 * @returns {boolean}
 */
export function isTerminalJobStatus(status) {
  return TERMINAL_JOB_STATUSES.has(status);
}

/**
 * Compute ring-adjacent 1-based seat numbers for a circular/ring table (`ARCHITECTURE.md` §2.1).
 * @param {number} seatNumber
 * @param {number} capacity
 * @returns {Array<number>}
 */
export function getRingAdjacentSeats(seatNumber, capacity) {
  if (!Number.isInteger(seatNumber) || !Number.isInteger(capacity) || seatNumber < 1 || seatNumber > capacity) {
    return [];
  }
  if (capacity === 1) return [];
  if (capacity === 2) return [seatNumber === 1 ? 2 : 1];
  const prev = seatNumber === 1 ? capacity : seatNumber - 1;
  const next = seatNumber === capacity ? 1 : seatNumber + 1;
  return [prev, next];
}
