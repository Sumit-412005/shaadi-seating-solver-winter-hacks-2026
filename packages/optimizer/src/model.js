import { RELATION_TYPE, RSVP_STATUS, SOFT_PREFERENCE_ID, TABLE_ZONE } from '@shaadi/domain';

/** Integer codes for table zones (index-based solver state). */
export const ZONE_CODE = Object.freeze({
  [TABLE_ZONE.WARM]: 0,
  [TABLE_ZONE.NEUTRAL]: 1,
  [TABLE_ZONE.DRAFT_PRONE]: 2,
});

/** Soft-preference order used by the validator's `combineScores` (`SP-01`..`SP-05`). */
export const SP_IDS = Object.freeze([
  SOFT_PREFERENCE_ID.SP_01,
  SOFT_PREFERENCE_ID.SP_02,
  SOFT_PREFERENCE_ID.SP_03,
  SOFT_PREFERENCE_ID.SP_04,
  SOFT_PREFERENCE_ID.SP_05,
]);

/** Static construction class (`ARCHITECTURE.md` §8.3 ordering): lower is more constrained. */
export const GUEST_CLASS = Object.freeze({
  WHEELCHAIR_AND_WARM: 0,
  WHEELCHAIR: 1,
  WARM: 2,
  UNCONSTRAINED: 3,
});

/**
 * @typedef {Object} Objective
 * @property {Float64Array} weights   Weight per SP index (0 when the component is excluded).
 * @property {Uint8Array} applicable  1 when the component is applicable to a complete plan.
 */

/**
 * @typedef {Object} SolverModel
 * @property {number} G                         Number of confirmed guests (solver variables).
 * @property {number} T                         Number of tables.
 * @property {number} F                         Number of families with >= 2 confirmed members.
 * @property {Array<object>} guests             Confirmed guests sorted by ID.
 * @property {Array<string>} guestIds
 * @property {Map<string, number>} guestIndexById
 * @property {Array<object>} tables             Tables sorted by ID.
 * @property {Array<string>} tableIds
 * @property {Map<string, number>} tableIndexById
 * @property {Uint8Array} isWc
 * @property {Uint8Array} isWarm
 * @property {Uint8Array} guestClass
 * @property {Int32Array} family                Family index per guest (-1 when not in a family of >= 2 confirmed).
 * @property {Array<Int32Array>} familyMembers
 * @property {Int32Array} famK
 * @property {Float64Array} famIdeal
 * @property {Array<string>} familyIds
 * @property {number} K                         Sum of famK.
 * @property {Array<Int32Array>} conflicts      Confirmed conflict neighbours per guest (sorted).
 * @property {Array<Int32Array>} friendIdx      SP-02-eligible friend neighbours per guest.
 * @property {Array<Int32Array>} friendW        Matching friend priorities.
 * @property {number} W2                        Sum of eligible friend priorities.
 * @property {Array<Int32Array>} affinity       Family members and eligible friends (guided moves).
 * @property {Int8Array} prefZone               SP-03 preferred zone code (-1 when not eligible).
 * @property {number} P                         Number of SP-03-eligible guests.
 * @property {Int32Array} cap
 * @property {Int32Array} wcSlots
 * @property {Int32Array} availWc               Wheelchair seats usable by wheelchair users (after locks).
 * @property {Int8Array} zone
 * @property {Uint8Array} warmTable
 * @property {number} maxCap
 * @property {Uint8Array} locked
 * @property {Int32Array} lockedTable
 * @property {Int32Array} lockedSeat
 * @property {Array<number>} lockedGuests       Locked guest indices (ascending).
 * @property {Int32Array} movable               Unlocked guest indices (ascending).
 * @property {Uint8Array} inR                   1 when the guest has an SP-05 baseline entry.
 * @property {Int32Array} baseTable             Baseline table index (-1 when absent or deleted).
 * @property {Int32Array} baseSeat              Baseline seat number (0 when absent).
 * @property {number} R                         Number of SP-05 baseline entries.
 * @property {Objective} objective              Full objective (all applicable weighted components).
 * @property {Objective} constructionObjective  Objective used by greedy construction (SP-04 excluded).
 * @property {Record<string, number>} weights   Resolved weights by SP ID.
 * @property {Array<Int32Array>} candidateTables Static candidate tables per guest class.
 * @property {Int32Array} staticRank            Construction priority rank per guest (0 = first).
 * @property {object} ctx                       Validator `ValidationContext` (no assignments) for registry calls.
 */

/**
 * Compute the SP-01 ideal pair count for a family of `k` confirmed members and max capacity `M`
 * (`PROJECT_REQUIREMENTS.md` §3.3), using the same arithmetic as the validator.
 * @param {number} k
 * @param {number} M
 * @returns {number}
 */
export function familyIdealPairs(k, M) {
  const g = Math.ceil(k / M);
  const q = Math.floor(k / g);
  const r = k % g;
  return (r * (q + 1) * q) / 2 + ((g - r) * q * (q - 1)) / 2;
}

/**
 * Build the immutable, index-based solver model from a validator context built on the
 * canonical snapshot. All iteration orders derive from ID-sorted arrays (`ADR-009`).
 *
 * @param {{
 *   ctx: object,
 *   weights: Record<string, number>,
 *   validLocks: Array<object>,
 * }} params
 * @returns {SolverModel}
 */
export function buildSolverModel({ ctx, weights, validLocks }) {
  const canonical = ctx.snapshot;
  const guests = ctx.confirmedGuests;
  const G = guests.length;
  const guestIds = guests.map((g) => g.id);
  const guestIndexById = new Map(guestIds.map((id, i) => [id, i]));

  const tables = canonical.tables;
  const T = tables.length;
  const tableIds = tables.map((t) => t.id);
  const tableIndexById = new Map(tableIds.map((id, i) => [id, i]));

  const isWc = new Uint8Array(G);
  const isWarm = new Uint8Array(G);
  const guestClass = new Uint8Array(G);
  const prefZone = new Int8Array(G).fill(-1);
  let P = 0;
  for (let i = 0; i < G; i++) {
    const guest = guests[i];
    isWc[i] = guest.requiresWheelchair ? 1 : 0;
    isWarm[i] = guest.requiresWarmSeating ? 1 : 0;
    guestClass[i] =
      isWc[i] && isWarm[i]
        ? GUEST_CLASS.WHEELCHAIR_AND_WARM
        : isWc[i]
          ? GUEST_CLASS.WHEELCHAIR
          : isWarm[i]
            ? GUEST_CLASS.WARM
            : GUEST_CLASS.UNCONSTRAINED;
    if (guest.preferredZone !== null && guest.preferredZone !== undefined && !guest.requiresWarmSeating) {
      prefZone[i] = ZONE_CODE[guest.preferredZone];
      P += 1;
    }
  }

  // Families with >= 2 confirmed members, indexed in first-appearance order over ID-sorted
  // confirmed guests (the validator's SP-01 iteration order).
  const membersByFamilyId = new Map();
  for (let i = 0; i < G; i++) {
    const familyId = guests[i].familyId;
    if (!familyId) continue;
    let list = membersByFamilyId.get(familyId);
    if (!list) {
      list = [];
      membersByFamilyId.set(familyId, list);
    }
    list.push(i);
  }
  const maxCap = ctx.maxTableCapacity;
  const family = new Int32Array(G).fill(-1);
  const familyMembers = [];
  const familyIds = [];
  const famKList = [];
  const famIdealList = [];
  for (const [familyId, members] of membersByFamilyId) {
    if (members.length < 2) continue;
    const f = familyMembers.length;
    familyMembers.push(Int32Array.from(members));
    familyIds.push(familyId);
    famKList.push(members.length);
    famIdealList.push(maxCap >= 1 ? familyIdealPairs(members.length, maxCap) : 0);
    for (const m of members) family[m] = f;
  }
  const F = familyMembers.length;
  const famK = Int32Array.from(famKList);
  const famIdeal = Float64Array.from(famIdealList);
  let K = 0;
  for (let f = 0; f < F; f++) K += famK[f];

  // Conflicts among confirmed guests.
  const conflicts = new Array(G);
  for (let i = 0; i < G; i++) {
    const raw = ctx.conflictsByGuest.get(guestIds[i]);
    const list = [];
    if (raw) {
      for (const otherId of raw) {
        const j = guestIndexById.get(otherId);
        if (j !== undefined && j !== i) list.push(j);
      }
    }
    list.sort((a, b) => a - b);
    conflicts[i] = Int32Array.from(list);
  }

  // SP-02-eligible friend edges in canonical relationship order.
  const friendLists = Array.from({ length: G }, () => []);
  let W2 = 0;
  for (const rel of canonical.relationships) {
    if (rel.type !== RELATION_TYPE.FRIEND) continue;
    const gA = ctx.guestsById.get(rel.guestIdA);
    const gB = ctx.guestsById.get(rel.guestIdB);
    if (!gA || !gB) continue;
    if (gA.rsvpStatus !== RSVP_STATUS.CONFIRMED || gB.rsvpStatus !== RSVP_STATUS.CONFIRMED) continue;
    if (gA.familyId && gA.familyId === gB.familyId) continue;
    const a = guestIndexById.get(rel.guestIdA);
    const b = guestIndexById.get(rel.guestIdB);
    const p = rel.priority ?? 1;
    friendLists[a].push([b, p]);
    friendLists[b].push([a, p]);
    W2 += p;
  }
  const friendIdx = new Array(G);
  const friendW = new Array(G);
  const affinity = new Array(G);
  for (let i = 0; i < G; i++) {
    const list = friendLists[i].sort((x, y) => x[0] - y[0]);
    friendIdx[i] = Int32Array.from(list.map((e) => e[0]));
    friendW[i] = Int32Array.from(list.map((e) => e[1]));
    const partners = new Set(list.map((e) => e[0]));
    if (family[i] >= 0) {
      for (const m of familyMembers[family[i]]) if (m !== i) partners.add(m);
    }
    affinity[i] = Int32Array.from([...partners].sort((x, y) => x - y));
  }

  // Tables.
  const cap = new Int32Array(T);
  const wcSlots = new Int32Array(T);
  const availWc = new Int32Array(T);
  const zone = new Int8Array(T);
  const warmTable = new Uint8Array(T);
  for (let t = 0; t < T; t++) {
    const table = tables[t];
    cap[t] = table.capacity;
    wcSlots[t] = table.wheelchairSlots;
    availWc[t] = table.wheelchairSlots;
    zone[t] = ZONE_CODE[table.zone];
    warmTable[t] = table.zone === TABLE_ZONE.WARM ? 1 : 0;
  }

  // Valid locks (already audited by the validator's auditLockedAssignments).
  const locked = new Uint8Array(G);
  const lockedTable = new Int32Array(G).fill(-1);
  const lockedSeat = new Int32Array(G);
  const lockedGuests = [];
  for (const lock of validLocks) {
    const g = guestIndexById.get(lock.guestId);
    const t = tableIndexById.get(lock.tableId);
    if (g === undefined || t === undefined) continue;
    locked[g] = 1;
    lockedTable[g] = t;
    lockedSeat[g] = lock.seatNumber;
    lockedGuests.push(g);
    if (!isWc[g] && lock.seatNumber <= wcSlots[t]) {
      availWc[t] -= 1;
    }
  }
  lockedGuests.sort((a, b) => a - b);
  const movableList = [];
  for (let i = 0; i < G; i++) if (!locked[i]) movableList.push(i);
  const movable = Int32Array.from(movableList);

  // SP-05 baseline entries: first canonical entry per still-confirmed guest.
  const inR = new Uint8Array(G);
  const baseTable = new Int32Array(G).fill(-1);
  const baseSeat = new Int32Array(G);
  let R = 0;
  const seen = new Set();
  for (const item of ctx.baselineAssignments ?? []) {
    if (!item || typeof item.guestId !== 'string' || seen.has(item.guestId)) continue;
    const g = guestIndexById.get(item.guestId);
    if (g === undefined) continue;
    seen.add(item.guestId);
    inR[g] = 1;
    baseTable[g] = tableIndexById.get(item.tableId) ?? -1;
    baseSeat[g] = Number.isInteger(item.seatNumber) ? item.seatNumber : 0;
    R += 1;
  }

  // Static applicability for complete plans (mirrors the validator's isApplicable rules).
  const applicable = new Uint8Array(5);
  applicable[0] = maxCap > 1 && F > 0 ? 1 : 0;
  applicable[1] = W2 > 0 ? 1 : 0;
  applicable[2] = P > 0 ? 1 : 0;
  applicable[3] = G > 0 ? 1 : 0;
  applicable[4] = R > 0 ? 1 : 0;
  const fullWeights = new Float64Array(5);
  const constructionWeights = new Float64Array(5);
  for (let i = 0; i < 5; i++) {
    const w = weights[SP_IDS[i]] ?? 0;
    fullWeights[i] = applicable[i] && w > 0 ? w : 0;
    constructionWeights[i] = i === 3 ? 0 : fullWeights[i];
  }

  // Static candidate tables per guest class (zone and wheelchair-seat supply only).
  const candidateTables = [];
  for (let cls = 0; cls < 4; cls++) {
    const needWc = cls === GUEST_CLASS.WHEELCHAIR_AND_WARM || cls === GUEST_CLASS.WHEELCHAIR;
    const needWarm = cls === GUEST_CLASS.WHEELCHAIR_AND_WARM || cls === GUEST_CLASS.WARM;
    const list = [];
    for (let t = 0; t < T; t++) {
      if (needWarm && !warmTable[t]) continue;
      if (needWc && availWc[t] < 1) continue;
      list.push(t);
    }
    candidateTables.push(Int32Array.from(list));
  }

  // Static construction priority (ARCHITECTURE.md §8.3): class, conflict degree desc,
  // family size desc, family index, guest ID.
  const order = Array.from({ length: G }, (_, i) => i);
  order.sort((a, b) => {
    if (guestClass[a] !== guestClass[b]) return guestClass[a] - guestClass[b];
    if (conflicts[a].length !== conflicts[b].length) return conflicts[b].length - conflicts[a].length;
    const ka = family[a] >= 0 ? famK[family[a]] : 0;
    const kb = family[b] >= 0 ? famK[family[b]] : 0;
    if (ka !== kb) return kb - ka;
    const fa = family[a] >= 0 ? family[a] : F;
    const fb = family[b] >= 0 ? family[b] : F;
    if (fa !== fb) return fa - fb;
    return a - b;
  });
  const staticRank = new Int32Array(G);
  order.forEach((g, rank) => {
    staticRank[g] = rank;
  });

  return {
    G,
    T,
    F,
    guests,
    guestIds,
    guestIndexById,
    tables,
    tableIds,
    tableIndexById,
    isWc,
    isWarm,
    guestClass,
    family,
    familyMembers,
    famK,
    famIdeal,
    familyIds,
    K,
    conflicts,
    friendIdx,
    friendW,
    W2,
    affinity,
    prefZone,
    P,
    cap,
    wcSlots,
    availWc,
    zone,
    warmTable,
    maxCap,
    locked,
    lockedTable,
    lockedSeat,
    lockedGuests,
    movable,
    inR,
    baseTable,
    baseSeat,
    R,
    objective: { weights: fullWeights, applicable },
    constructionObjective: { weights: constructionWeights, applicable },
    weights,
    candidateTables,
    staticRank,
    ctx,
  };
}
