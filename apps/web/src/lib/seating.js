/**
 * Puts the lists of the backend together for the screens: who sits where, who has no seat, what is free.
 * Nothing here decides whether a plan is valid. That is the answer of the backend.
 */
import { RSVP_STATUS, TABLE_ZONE, buildRelationshipIndexes, getGuestFullName, getTableSeatSlots } from '@shaadi/domain';

const byId = (list) => new Map(list.map((entity) => [entity.id, entity]));

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** "Table 2" comes before "Table 10". */
export const compareText = (a, b) => collator.compare(a, b);

export const guestName = (guest) => (guest ? getGuestFullName(guest) : 'Deleted guest');

/** Two letters for a seat: "AK" for Aarav Kapoor. */
export const initialsOf = (guest) =>
  [guest?.firstName, guest?.lastName]
    .map((name) => (name ?? '').trim().charAt(0))
    .join('')
    .toUpperCase() || '?';

/**
 * @param {{ guests: Array<object>, families: Array<object>, tables: Array<object>, relationships: Array<object>, assignments: Array<object>|null }} data
 */
export function buildSeatingView({ guests, families, tables, relationships, assignments }) {
  const tableById = byId(tables);
  // After the plan was made, a table can have been deleted or made smaller. Nobody has the seats that it lost.
  const seats = (assignments ?? []).filter(({ tableId, seatNumber }) => seatNumber <= (tableById.get(tableId)?.capacity ?? 0));
  const guestById = byId(guests);
  const seatOf = seatsByGuest(seats);
  const seatsAt = new Map(tables.map((table) => [table.id, new Map()]));
  for (const seat of seats) seatsAt.get(seat.tableId).set(seat.seatNumber, seat);
  const { conflictsByGuest, friendsByGuest } = buildRelationshipIndexes(relationships);
  const isComing = (guest) => guest?.rsvpStatus === RSVP_STATUS.CONFIRMED;
  const coming = guests.filter(isComing);
  const capacity = tables.reduce((sum, table) => sum + table.capacity, 0);
  return {
    guestById,
    familyById: byId(families),
    tableById,
    seatOf,
    seatsAt,
    conflictsByGuest,
    friendsByGuest,
    sortedTables: tables.toSorted((a, b) => compareText(a.label, b.label)),
    /** Confirmed guests who have a seat in the plan, and those for whom it has none. */
    seatedGuests: coming.filter((guest) => seatOf.has(guest.id)),
    unseatedGuests: coming.filter((guest) => !seatOf.has(guest.id)),
    /** Seats that the plan still holds for guests who are not coming. */
    seatsToRelease: seats.filter((seat) => !isComing(guestById.get(seat.guestId))),
    capacity,
    /** Seats that are taken, also by guests who are not coming. */
    assigned: seats.length,
    available: capacity - seats.length,
  };
}

/** @typedef {ReturnType<typeof buildSeatingView>} SeatingView */

/**
 * A message of the backend, which names guests, tables and families by their IDs, with the names that the planner
 * knows. An ID that is not on this page stays as it is.
 * @param {string} text
 * @param {SeatingView} view
 */
export const withNames = (text, { guestById, tableById, familyById }) =>
  text.replace(/\b(?:gst|tbl|fam)_\w+/g, (id) => (guestById.has(id) ? guestName(guestById.get(id)) : (tableById.get(id)?.label ?? familyById.get(id)?.name ?? id)));

/** A name for a new table that no table has yet. "Table 4" and "Table 04" count as the same. */
export function suggestTableLabel(tables) {
  for (let number = tables.length + 1; ; number++) {
    const label = `Table ${String(number).padStart(2, '0')}`;
    if (!tables.some((table) => compareText(table.label, label) === 0)) return label;
  }
}

/** @param {Array<object>|null} assignments */
export const seatsByGuest = (assignments) => new Map((assignments ?? []).map((seat) => [seat.guestId, seat]));

/**
 * All seats of a table in order, with the guests of the plan.
 * @param {object} table
 * @param {SeatingView} view
 */
export const seatsOfTable = (table, view) =>
  getTableSeatSlots(table).map((slot) => {
    const seat = view.seatsAt.get(table.id)?.get(slot.seatNumber) ?? null;
    return { ...slot, seat, guest: seat ? (view.guestById.get(seat.guestId) ?? null) : null };
  });

/** @param {{ zone: string }} table */
export const isWarm = (table) => table.zone === TABLE_ZONE.WARM;

/**
 * The guests of a table by family, largest family first, guests without one at the end.
 * @param {object} table
 * @param {SeatingView} view
 * @returns {Array<{ family: object|null, guests: Array<{ guest: object, seat: object }> }>}
 */
export function familiesAtTable(table, view) {
  const taken = seatsOfTable(table, view).filter(({ guest }) => guest);
  const groups = Map.groupBy(taken, ({ guest }) => guest.familyId ?? null);
  return [...groups]
    .map(([familyId, members]) => ({ family: view.familyById.get(familyId) ?? null, guests: members }))
    .sort((a, b) => Number(!a.family) - Number(!b.family) || b.guests.length - a.guests.length || compareText(a.family?.name ?? '', b.family?.name ?? ''));
}

export const NEED = Object.freeze({ WHEELCHAIR: 'WHEELCHAIR', WARM: 'WARM', PREFERS_WARM: 'PREFERS_WARM', CONFLICT: 'CONFLICT' });
export const SEATED = Object.freeze({ YES: 'YES', NO: 'NO' });
export const NO_FAMILY = 'none';

const HAS_NEED = new Map([
  [NEED.WHEELCHAIR, (guest) => guest.requiresWheelchair],
  [NEED.WARM, (guest) => guest.requiresWarmSeating],
  [NEED.PREFERS_WARM, (guest) => guest.preferredZone === TABLE_ZONE.WARM],
  [NEED.CONFLICT, (guest, view) => view.conflictsByGuest.has(guest.id)],
]);

/** Guests without a family or a seat come last. */
const LAST = '\uFFFF';

const sortByName = (guest) => [guestName(guest), ''];
const SORT = new Map([
  ['family', (guest, view) => [view.familyById.get(guest.familyId)?.name ?? LAST, guestName(guest)]],
  [
    'table',
    (guest, view) => {
      const seat = view.seatOf.get(guest.id);
      return seat ? [view.tableById.get(seat.tableId).label, String(seat.seatNumber)] : [LAST, guestName(guest)];
    },
  ],
]);

/** Whether every word of the search is in the name of the guest or of the family. */
const matchesSearch = (words, guest, view) => {
  const text = `${guestName(guest)} ${view.familyById.get(guest.familyId)?.name ?? ''}`.toLocaleLowerCase();
  return words.every((word) => text.includes(word));
};

const wordsOf = (search) => search.toLocaleLowerCase().split(/\s+/).filter(Boolean);

/**
 * The filters come from the address of the page, so they can have any value. A need or an order that does not exist is ignored.
 * @param {Array<object>} guests
 * @param {SeatingView} view
 * @param {{ search?: string, rsvp?: string, familyId?: string, need?: string, seated?: string, sort?: string }} filters
 */
export function filterGuests(guests, view, { search = '', rsvp, familyId, need, seated, sort } = {}) {
  const words = wordsOf(search);
  const hasNeed = HAS_NEED.get(need);
  const found = guests.filter(
    (guest) =>
      (!rsvp || guest.rsvpStatus === rsvp) &&
      (!familyId || (guest.familyId ?? NO_FAMILY) === familyId) &&
      (!hasNeed || hasNeed(guest, view)) &&
      (!seated || view.seatOf.has(guest.id) === (seated === SEATED.YES)) &&
      matchesSearch(words, guest, view),
  );
  const keyOf = SORT.get(sort) ?? sortByName;
  const keys = new Map(found.map((guest) => [guest.id, keyOf(guest, view)]));
  const compareKeys = (x, y) => (x === y ? 0 : x === LAST ? 1 : y === LAST ? -1 : compareText(x, y));
  return found.sort((a, b) => {
    const [x, y] = [keys.get(a.id), keys.get(b.id)];
    return compareKeys(x[0], y[0]) || compareText(x[1], y[1]);
  });
}

/**
 * Families with their members, for the RSVP screen: first the families that still have to answer. A guest
 * without a family is a group of one.
 * @param {SeatingView} view
 * @param {{ search?: string, onlyPending?: boolean }} filters
 * @returns {Array<{ key: string, name: string, members: Array<object>, pending: number }>}
 */
export function familiesWithMembers(view, { search = '', onlyPending = false } = {}) {
  const words = wordsOf(search);
  return [...Map.groupBy(view.guestById.values(), (guest) => guest.familyId ?? guest.id)]
    .map(([key, guests]) => ({
      key,
      name: view.familyById.get(key)?.name ?? guestName(guests[0]),
      members: guests.toSorted((a, b) => compareText(guestName(a), guestName(b))),
      pending: guests.filter((guest) => guest.rsvpStatus === RSVP_STATUS.PENDING).length,
    }))
    .filter(({ name, members, pending }) => {
      const text = [name, ...members.map(guestName)].join(' ').toLocaleLowerCase();
      return (!onlyPending || pending > 0) && words.every((word) => text.includes(word));
    })
    .sort((a, b) => b.pending - a.pending || compareText(a.name, b.name));
}

/**
 * The tables that a new plan changes, with what happens at each of them.
 * @param {{ added: string[], removed: string[], moved: object[], reseated: object[] }} details  From the plan comparison of the backend.
 * @param {{ after: Map<string, object>, before: Map<string, object> }} seats  Seat by guest, in the new and in the old plan.
 * @returns {Array<{ tableId: string, arriving: string[], leaving: string[], reseated: string[] }>}
 */
export function changesByTable({ added, removed, moved, reseated }, { after, before }) {
  const changes = new Map();
  const note = (tableId, kind, guestId) => {
    if (!tableId) return;
    if (!changes.has(tableId)) changes.set(tableId, { tableId, arriving: [], leaving: [], reseated: [] });
    changes.get(tableId)[kind].push(guestId);
  };
  for (const guestId of added) note(after.get(guestId)?.tableId, 'arriving', guestId);
  for (const guestId of removed) note(before.get(guestId)?.tableId, 'leaving', guestId);
  for (const { guestId, fromTableId, toTableId } of moved) {
    note(fromTableId, 'leaving', guestId);
    note(toTableId, 'arriving', guestId);
  }
  for (const { guestId, tableId } of reseated) note(tableId, 'reseated', guestId);
  return [...changes.values()];
}
