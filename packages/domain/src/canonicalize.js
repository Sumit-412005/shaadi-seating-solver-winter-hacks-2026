import { buildRelationshipId, isValidEntityId } from './ids.js';
import { ID_PREFIX } from './enums.js';

/**
 * Strict UTF-16 code-unit comparison for deterministic sorting across environments.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function compareIds(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Return a shallow-cloned Relationship with normalized guestIdA < guestIdB and canonical id.
 * Does not mutate the input object.
 * @template {import('./models/relationship.js').Relationship} T
 * @param {T} rel
 * @returns {T}
 */
export function canonicalizeRelationship(rel) {
  const a = rel?.guestIdA;
  const b = rel?.guestIdB;
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b || a === b) {
    return { ...rel };
  }
  const [guestIdA, guestIdB] = a < b ? [a, b] : [b, a];
  const id =
    isValidEntityId(guestIdA, ID_PREFIX.GUEST) && isValidEntityId(guestIdB, ID_PREFIX.GUEST)
      ? buildRelationshipId(guestIdA, guestIdB)
      : rel.id;
  return {
    ...rel,
    id,
    guestIdA,
    guestIdB,
  };
}

/**
 * Last sort key, for entries with the same guest, table and seat. Only malformed plans contain such
 * entries, but input order must not show in their validation result either (`NFR-03`).
 * @param {import('./models/seatAssignment.js').SeatAssignment} assignment
 * @returns {string}
 */
function duplicateKey({ seatNumber, slotType, isLocked }) {
  return `${typeof seatNumber} ${seatNumber} ${slotType} ${isLocked}`;
}

/**
 * Return a new array of shallow-cloned assignments sorted deterministically by guestId, tableId, seatNumber.
 * A null entry becomes an entry without IDs: malformed input is reported by the validator, not dropped here.
 * @param {Array<import('./models/seatAssignment.js').SeatAssignment>} assignments
 * @returns {Array<import('./models/seatAssignment.js').SeatAssignment>}
 */
export function canonicalizeAssignments(assignments = []) {
  return assignments
    .map((item) => ({
      ...item,
      explanations: Array.isArray(item?.explanations) ? item.explanations.map((e) => ({ ...e })) : [],
    }))
    .sort((a, b) => {
      const byGuest = compareIds(a.guestId ?? '', b.guestId ?? '');
      if (byGuest !== 0) return byGuest;
      const byTable = compareIds(a.tableId ?? '', b.tableId ?? '');
      if (byTable !== 0) return byTable;
      const bySeat = (a.seatNumber ?? 0) - (b.seatNumber ?? 0);
      if (bySeat !== 0) return bySeat;
      return compareIds(duplicateKey(a), duplicateKey(b));
    });
}

/**
 * Return a new array of shallow-cloned assignments sorted by tableId, seatNumber, then guestId.
 * @param {Array<import('./models/seatAssignment.js').SeatAssignment>} assignments
 * @returns {Array<import('./models/seatAssignment.js').SeatAssignment>}
 */
export function sortAssignmentsBySeat(assignments = []) {
  return assignments
    .map((item) => ({
      ...item,
      explanations: Array.isArray(item?.explanations) ? item.explanations.map((e) => ({ ...e })) : [],
    }))
    .sort((a, b) => {
      const byTable = compareIds(a.tableId ?? '', b.tableId ?? '');
      if (byTable !== 0) return byTable;
      const bySeat = (a.seatNumber ?? 0) - (b.seatNumber ?? 0);
      if (bySeat !== 0) return bySeat;
      const byGuest = compareIds(a.guestId ?? '', b.guestId ?? '');
      if (byGuest !== 0) return byGuest;
      return compareIds(duplicateKey(a), duplicateKey(b));
    });
}

/**
 * Sort entities deterministically by `id` and shallow-clone each item so input order cannot leak.
 * @template {{ id?: string }} T
 * @param {Array<T>} items
 * @returns {Array<T>}
 */
function sortEntitiesById(items = []) {
  return items
    .map((item) => ({ ...item }))
    .sort((a, b) => compareIds(a.id ?? '', b.id ?? ''));
}

/**
 * Canonicalize an event snapshot without mutating its inputs (`NFR-03`, `ADR-009`).
 * @param {{
 *   event: import('./models/weddingEvent.js').WeddingEvent,
 *   families?: Array<import('./models/family.js').Family>,
 *   guests?: Array<import('./models/guest.js').Guest>,
 *   tables?: Array<import('./models/table.js').Table>,
 *   relationships?: Array<import('./models/relationship.js').Relationship>,
 *   baselineAssignments?: Array<import('./models/seatAssignment.js').SeatAssignment>
 * }} snapshot
 * @returns {{
 *   event: import('./models/weddingEvent.js').WeddingEvent,
 *   families: Array<import('./models/family.js').Family>,
 *   guests: Array<import('./models/guest.js').Guest>,
 *   tables: Array<import('./models/table.js').Table>,
 *   relationships: Array<import('./models/relationship.js').Relationship>,
 *   baselineAssignments?: Array<import('./models/seatAssignment.js').SeatAssignment>
 * }}
 */
export function canonicalizeSnapshot(snapshot) {
  const normalizedRelationships = (snapshot.relationships ?? [])
    .map((rel) => canonicalizeRelationship(rel))
    .sort((a, b) => {
      const byPairA = compareIds(a.guestIdA ?? '', b.guestIdA ?? '');
      if (byPairA !== 0) return byPairA;
      const byPairB = compareIds(a.guestIdB ?? '', b.guestIdB ?? '');
      if (byPairB !== 0) return byPairB;
      return compareIds(a.id ?? '', b.id ?? '');
    });

  const result = {
    event: snapshot.event ? { ...snapshot.event } : snapshot.event,
    families: sortEntitiesById(snapshot.families),
    guests: sortEntitiesById(snapshot.guests),
    tables: sortEntitiesById(snapshot.tables),
    relationships: normalizedRelationships,
  };

  if (snapshot.baselineAssignments !== undefined) {
    result.baselineAssignments = canonicalizeAssignments(snapshot.baselineAssignments);
  }

  return result;
}
