/**
 * Independent oracles for the validator tests. They are written from the definitions in
 * PROJECT_REQUIREMENTS.md §2.1 and ARCHITECTURE.md §7.1, never from the source under test, so that they
 * can contradict it.
 */
import { RELATION_TYPE, RSVP_STATUS, SLOT_TYPE, TABLE_ZONE } from '@shaadi/domain';

/**
 * Exhaustive backtracking feasibility solver for tiny instances (about 7 confirmed guests, 3 tables).
 * Ground truth for F1-F5 exactness (conflict-free) and F1-F8 soundness (with conflicts).
 * @param {object} snapshot
 * @param {Array<{ guestId: string, tableId: string, seatNumber: number }>} [locks] Valid locks, pinned first.
 */
export function isBruteForceFeasible(snapshot, locks = []) {
  const lockedIds = new Set(locks.map((a) => a.guestId));
  const unplaced = snapshot.guests.filter((g) => g.rsvpStatus === RSVP_STATUS.CONFIRMED && !lockedIds.has(g.id));
  const tables = snapshot.tables;
  const conflicts = new Map();
  for (const r of snapshot.relationships) {
    if (r.type !== RELATION_TYPE.CONFLICT) continue;
    if (!conflicts.has(r.guestIdA)) conflicts.set(r.guestIdA, new Set());
    if (!conflicts.has(r.guestIdB)) conflicts.set(r.guestIdB, new Set());
    conflicts.get(r.guestIdA).add(r.guestIdB);
    conflicts.get(r.guestIdB).add(r.guestIdA);
  }

  const locksAt = tables.map((t) => locks.filter((a) => a.tableId === t.id));
  const counts = locksAt.map((list) => list.length);
  const wcCounts = locksAt.map((list, tIdx) => list.filter((a) => a.seatNumber <= tables[tIdx].wheelchairSlots).length);
  const occupants = locksAt.map((list) => list.map((a) => a.guestId));

  function backtrack(idx) {
    if (idx === unplaced.length) return true;
    const guest = unplaced[idx];
    const guestConflicts = conflicts.get(guest.id);

    for (let tIdx = 0; tIdx < tables.length; tIdx++) {
      const table = tables[tIdx];
      if (counts[tIdx] + 1 > table.capacity) continue;
      if (guest.requiresWarmSeating && table.zone !== TABLE_ZONE.WARM) continue;
      if (guest.requiresWheelchair && wcCounts[tIdx] + 1 > table.wheelchairSlots) continue;

      let conflictHit = false;
      if (guestConflicts) {
        for (const otherId of occupants[tIdx]) {
          if (guestConflicts.has(otherId)) {
            conflictHit = true;
            break;
          }
        }
      }
      if (conflictHit) continue;

      counts[tIdx] += 1;
      if (guest.requiresWheelchair) wcCounts[tIdx] += 1;
      occupants[tIdx].push(guest.id);

      if (backtrack(idx + 1)) return true;

      occupants[tIdx].pop();
      if (guest.requiresWheelchair) wcCounts[tIdx] -= 1;
      counts[tIdx] -= 1;
    }
    return false;
  }

  return backtrack(0);
}

/**
 * Every violation of HC-01..HC-07 in an arbitrary plan, as sorted `"<constraint> <code> <guest IDs>"` lines.
 * An entry without a guest or table ID only counts for HC-07, and an unknown guest is reported as unknown,
 * not as sharing a seat.
 * @param {object} snapshot
 * @param {Array<unknown>} plan
 * @returns {Array<string>}
 */
export function expectedViolations({ tables, guests, relationships }, plan) {
  const found = [];
  const add = (rule, ...guestIds) => found.push([rule, ...guestIds.sort()].join(' '));
  const isSeat = (n, last) => Number.isInteger(n) && n >= 1 && n <= last;
  const placed = plan.filter((a) => a?.guestId && a.tableId);

  for (const table of tables) {
    const here = placed.filter((a) => a.tableId === table.id);
    if (here.length > table.capacity) add('HC-01 CAPACITY_EXCEEDED', ...here.map((a) => a.guestId));
    for (const { type, guestIdA, guestIdB } of relationships) {
      const bothHere = [guestIdA, guestIdB].every((id) => here.some((a) => a.guestId === id));
      if (type === RELATION_TYPE.CONFLICT && bothHere) add('HC-02 CONFLICT_SAME_TABLE', guestIdA, guestIdB);
    }
    for (let seat = 1; seat <= table.capacity; seat++) {
      const sharing = here.filter((a) => a.seatNumber === seat && guests.some((g) => g.id === a.guestId));
      if (sharing.length > 1) add('HC-07 DUPLICATE_SEAT_SLOT', ...sharing.map((a) => a.guestId));
    }
  }
  for (const guest of guests) {
    const seats = placed.filter((a) => a.guestId === guest.id).length;
    if (guest.rsvpStatus !== RSVP_STATUS.CONFIRMED) {
      if (seats > 0) add('HC-06 NON_CONFIRMED_GUEST_SEATED', guest.id);
    } else if (seats !== 1) {
      add(seats === 0 ? 'HC-05 UNSEATED_CONFIRMED_GUEST' : 'HC-05 DUPLICATE_GUEST_ASSIGNMENT', guest.id);
    }
  }
  for (const a of plan) {
    const guest = guests.find((g) => g.id === a?.guestId);
    const table = tables.find((t) => t.id === a?.tableId);
    if (!guest || !table) {
      add('HC-07 UNKNOWN_REFERENCE', ...(a?.guestId ? [a.guestId] : []));
      continue;
    }
    if (guest.requiresWheelchair && !isSeat(a.seatNumber, table.wheelchairSlots)) add('HC-03 WHEELCHAIR_VIOLATION', guest.id);
    if (guest.requiresWarmSeating && table.zone !== TABLE_ZONE.WARM) add('HC-04 WARM_SEATING_VIOLATION', guest.id);
    const slotType = a.seatNumber <= table.wheelchairSlots ? SLOT_TYPE.WHEELCHAIR : SLOT_TYPE.STANDARD;
    if (!isSeat(a.seatNumber, table.capacity)) add('HC-07 INVALID_SEAT_NUMBER', guest.id);
    else if (a.slotType !== slotType) add('HC-07 SLOT_TYPE_MISMATCH', guest.id);
  }
  return found.sort();
}
