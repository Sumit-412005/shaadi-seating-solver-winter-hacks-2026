import { Mulberry32 } from '../../src/prng.js';
import { DECLINED, DRAFT_PRONE, NEUTRAL, PENDING, WARM, buildScenario } from './builders.js';

/**
 * Deterministic "rich" small wedding: families, friends (priorities 1–3), sparse conflicts,
 * wheelchair, warm and wheelchair+warm guests, zone preferences and a few PENDING/DECLINED guests.
 * Capacity is comfortable so construction always succeeds.
 * @param {number} seed
 * @param {{ guests?: number, tables?: number, withWheelchair?: boolean }} [options]
 */
export function richScenario(seed, { guests = 36, tables = 8, withWheelchair = true } = {}) {
  const rng = new Mulberry32(seed);
  const tableSpecs = Array.from({ length: tables }, (_, i) => ({
    capacity: 6 - (i % 2),
    wheelchairSlots: withWheelchair && i % 3 === 0 ? 2 : 0,
    zone: i % 4 === 0 ? WARM : i % 4 === 1 ? DRAFT_PRONE : NEUTRAL,
  }));
  const familySizes = [];
  let assigned = 0;
  while (assigned < guests * 0.6) {
    const k = 2 + rng.nextInt(4);
    familySizes.push(k);
    assigned += k;
  }
  const guestSpecs = [];
  familySizes.forEach((k, f) => {
    for (let i = 0; i < k && guestSpecs.length < guests; i++) guestSpecs.push({ family: f });
  });
  while (guestSpecs.length < guests) guestSpecs.push({});
  const zones = [WARM, NEUTRAL, DRAFT_PRONE];
  guestSpecs.forEach((g, i) => {
    if (rng.next() < 0.5) g.pref = zones[rng.nextInt(3)];
    if (i % 9 === 4) g.warm = true;
    if (withWheelchair && i % 13 === 6) g.wc = true;
  });
  if (withWheelchair) Object.assign(guestSpecs[guests - 1], { wc: true, warm: true });
  // A few non-confirmed guests (never seated).
  guestSpecs[3].rsvp = PENDING;
  guestSpecs[11].rsvp = DECLINED;
  guestSpecs[20].rsvp = PENDING;
  const friends = [];
  for (let i = 0; i < guests; i++) {
    const j = rng.nextInt(guests);
    if (j !== i && guestSpecs[i].family === undefined) friends.push([i, j, 1 + rng.nextInt(3)]);
  }
  const conflicts = [];
  const seen = new Set();
  for (let c = 0; c < Math.floor(guests / 4); c++) {
    const a = rng.nextInt(guests);
    const b = rng.nextInt(guests);
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (a === b || seen.has(key)) continue;
    seen.add(key);
    conflicts.push([a, b]);
  }
  const friendPairs = friends.filter(([a, b]) => {
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return buildScenario({ tables: tableSpecs, guests: guestSpecs, conflicts, friends: friendPairs });
}

/**
 * AC-06 RSVP churn on a wedding with an active plan (`PROJECT_REQUIREMENTS.md` §7.1): lock every
 * `lockEvery`-th baseline assignment, decline `declines` unlocked confirmed guests (deterministic
 * picks), confirm the first PENDING family of exactly `familySize` members, bump `dataVersion`.
 * @param {object} snapshot  Snapshot the baseline was built from.
 * @param {Array<object>} baselineAssignments  Active plan assignments.
 */
export function rsvpChurnScenario(snapshot, baselineAssignments, { lockEvery = 60, declines = 5, familySize = 4 } = {}) {
  const byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const baseline = baselineAssignments.map((a, i) => (i % lockEvery === 0 ? { ...a, isLocked: true } : a));
  const lockedIds = new Set(baseline.filter((a) => a.isLocked).map((a) => a.guestId));
  const confirmed = snapshot.guests
    .filter((g) => g.rsvpStatus === 'CONFIRMED' && !lockedIds.has(g.id))
    .sort((a, b) => byId(a.id, b.id));
  const step = Math.floor(confirmed.length / declines);
  const declinedIds = new Set(Array.from({ length: declines }, (_, k) => confirmed[k * step + 5].id));
  const pendingByFamily = new Map();
  for (const g of snapshot.guests) {
    if (g.rsvpStatus !== 'PENDING' || !g.familyId) continue;
    pendingByFamily.set(g.familyId, [...(pendingByFamily.get(g.familyId) ?? []), g.id]);
  }
  const familyId = [...pendingByFamily.keys()].sort(byId).find((f) => pendingByFamily.get(f).length === familySize);
  if (!familyId) throw new Error(`no PENDING family of ${familySize}`);
  const newlyConfirmedIds = new Set(pendingByFamily.get(familyId));
  const updated = {
    ...snapshot,
    event: { ...snapshot.event, dataVersion: snapshot.event.dataVersion + 1 },
    guests: snapshot.guests.map((g) =>
      declinedIds.has(g.id)
        ? { ...g, rsvpStatus: 'DECLINED' }
        : newlyConfirmedIds.has(g.id)
          ? { ...g, rsvpStatus: 'CONFIRMED' }
          : g,
    ),
  };
  return { snapshot: updated, baseline, lockedIds, declinedIds, newlyConfirmedIds, familyId };
}
