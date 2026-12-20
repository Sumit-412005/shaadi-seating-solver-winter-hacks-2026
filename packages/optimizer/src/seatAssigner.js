import { InternalInvariantError, SLOT_TYPE, getTableSeatSlots } from '@shaadi/domain';

/**
 * Order guests so that family members are consecutive and units with friend links follow
 * each other (best-effort ring adjacency, `FR-07`). Deterministic.
 * @param {import('./model.js').SolverModel} model
 * @param {Array<number>} guests Guest indices (ascending).
 * @returns {Array<number>}
 */
export function orderForAdjacency(model, guests) {
  const unitsByFamily = new Map();
  const units = [];
  for (const g of guests) {
    const f = model.family[g];
    if (f >= 0) {
      let unit = unitsByFamily.get(f);
      if (!unit) {
        unit = [];
        unitsByFamily.set(f, unit);
        units.push(unit);
      }
      unit.push(g);
    } else {
      units.push([g]);
    }
  }
  units.sort((a, b) => b.length - a.length || a[0] - b[0]);

  const unitOf = new Map();
  units.forEach((unit, i) => {
    for (const g of unit) unitOf.set(g, i);
  });
  const linkWeight = (fromUnit, toUnitIndex) => {
    let w = 0;
    for (const g of fromUnit) {
      const fi = model.friendIdx[g];
      const fw = model.friendW[g];
      for (let k = 0; k < fi.length; k++) {
        if (unitOf.get(fi[k]) === toUnitIndex) w += fw[k];
      }
    }
    return w;
  };

  const ordered = [];
  const used = new Uint8Array(units.length);
  let current = 0;
  for (let placed = 0; placed < units.length; placed++) {
    used[current] = 1;
    for (const g of units[current]) ordered.push(g);
    let next = -1;
    let nextWeight = -1;
    for (let i = 0; i < units.length; i++) {
      if (used[i]) continue;
      const w = linkWeight(units[current], i);
      if (w > nextWeight) {
        nextWeight = w;
        next = i;
      }
    }
    if (next < 0) break;
    current = next;
  }
  return ordered;
}

/**
 * Phase 3 — seat assignment (`ARCHITECTURE.md` §8.5). Per table:
 * 1. locked guests keep their seats;
 * 2. when `preserveBaselineSeats` (SP-05 active): wheelchair users keep a free baseline
 *    wheelchair seat;
 * 3. remaining wheelchair users take free wheelchair seats (seats not wanted by retained
 *    guests first, then lowest number);
 * 4. when preserving: other guests keep their free baseline seat at the same table;
 * 5. everyone else is ordered by family/friend links and fills free STANDARD seats, then
 *    leftover WHEELCHAIR seats, in ring order.
 * Seat slots come from the domain's `getTableSeatSlots`, so `slotType` always matches the
 * seat number (HC-07). Throws `InternalInvariantError` if a table-level invariant was broken.
 *
 * @param {import('./model.js').SolverModel} model
 * @param {Int32Array|Array<number>} tableOf Complete table assignment.
 * @param {{ preserveBaselineSeats: boolean }} options
 * @returns {Int32Array} Seat number per guest index.
 */
export function assignSeats(model, tableOf, { preserveBaselineSeats }) {
  const { G, T } = model;
  const seatOf = new Int32Array(G);
  const guestsByTable = Array.from({ length: T }, () => []);
  for (let g = 0; g < G; g++) {
    const t = tableOf[g];
    if (!(t >= 0 && t < T)) {
      throw new InternalInvariantError(`Seat assignment requires a complete plan; guest ${model.guestIds[g]} is unplaced.`);
    }
    guestsByTable[t].push(g);
  }

  for (let t = 0; t < T; t++) {
    const guests = guestsByTable[t];
    if (guests.length === 0) continue;
    const table = model.tables[t];
    const slots = getTableSeatSlots(table);
    if (guests.length > slots.length) {
      throw new InternalInvariantError(`Table ${table.id} holds ${guests.length} guests for ${slots.length} seats.`);
    }
    const occupant = new Int32Array(slots.length + 1).fill(-1);
    const seat = (g, seatNumber) => {
      occupant[seatNumber] = g;
      seatOf[g] = seatNumber;
    };
    const isFree = (seatNumber) => seatNumber >= 1 && seatNumber <= slots.length && occupant[seatNumber] === -1;
    const isWheelchairSeat = (seatNumber) => slots[seatNumber - 1].slotType === SLOT_TYPE.WHEELCHAIR;
    const wantsBaseline = (g) =>
      preserveBaselineSeats &&
      model.inR[g] === 1 &&
      model.baseTable[g] === t &&
      model.baseSeat[g] >= 1 &&
      model.baseSeat[g] <= slots.length;

    for (const g of guests) {
      if (!model.locked[g]) continue;
      const s = model.lockedSeat[g];
      if (!isFree(s)) throw new InternalInvariantError(`Locked seat ${s} at table ${table.id} is not available.`);
      seat(g, s);
    }

    const open = guests.filter((g) => !model.locked[g]);
    const wheelchairUsers = open.filter((g) => model.isWc[g]);
    const others = open.filter((g) => !model.isWc[g]);
    const done = new Set();

    for (const g of wheelchairUsers) {
      if (wantsBaseline(g) && isWheelchairSeat(model.baseSeat[g]) && isFree(model.baseSeat[g])) {
        seat(g, model.baseSeat[g]);
        done.add(g);
      }
    }
    const claimed = new Set();
    for (const g of others) if (wantsBaseline(g)) claimed.add(model.baseSeat[g]);
    const freeWheelchair = slots
      .filter((s) => s.slotType === SLOT_TYPE.WHEELCHAIR && isFree(s.seatNumber))
      .map((s) => s.seatNumber)
      .sort((a, b) => Number(claimed.has(a)) - Number(claimed.has(b)) || a - b);
    for (const g of wheelchairUsers) {
      if (done.has(g)) continue;
      const s = freeWheelchair.shift();
      if (s === undefined) {
        throw new InternalInvariantError(`Table ${table.id} has no free wheelchair seat for guest ${model.guestIds[g]}.`);
      }
      seat(g, s);
      done.add(g);
    }

    for (const g of others) {
      if (wantsBaseline(g) && isFree(model.baseSeat[g])) {
        seat(g, model.baseSeat[g]);
        done.add(g);
      }
    }

    const rest = orderForAdjacency(
      model,
      others.filter((g) => !done.has(g)),
    );
    const freeSeats = [
      ...slots.filter((s) => s.slotType === SLOT_TYPE.STANDARD && isFree(s.seatNumber)).map((s) => s.seatNumber),
      ...slots.filter((s) => s.slotType === SLOT_TYPE.WHEELCHAIR && isFree(s.seatNumber)).map((s) => s.seatNumber),
    ];
    if (freeSeats.length < rest.length) {
      throw new InternalInvariantError(`Table ${table.id} has too few free seats for its guests.`);
    }
    rest.forEach((g, i) => seat(g, freeSeats[i]));
  }
  return seatOf;
}
