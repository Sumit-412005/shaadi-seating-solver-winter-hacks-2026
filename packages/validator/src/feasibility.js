import {
  FEASIBILITY_CHECK_ID,
  FEASIBILITY_WARNING_CODE,
  RSVP_STATUS,
  TABLE_ZONE,
  buildRelationshipIndexes,
  canonicalizeSnapshot,
  compareIds,
  computeEventCapacitySummary,
  computeGuestDemandSummary,
  validateEventSnapshot,
} from '@shaadi/domain';
import { auditLockedAssignments } from './locks.js';

/**
 * Deterministic greedy search for a large clique of mutually conflicting guests
 * within `guestIds`. Sound (any returned array is a true clique) but incomplete.
 *
 * @param {Array<string>} guestIds
 * @param {Map<string, Set<string>>} conflictsByGuest
 * @returns {Array<string>} Sorted guest IDs forming the largest clique found.
 */
export function findGreedyConflictClique(guestIds, conflictsByGuest) {
  const uniqueSorted = [...new Set(guestIds)].sort(compareIds);
  if (uniqueSorted.length === 0) {
    return [];
  }

  const subsetSet = new Set(uniqueSorted);
  const inDegree = new Map();
  const candidates = [];

  for (const id of uniqueSorted) {
    const raw = conflictsByGuest.get(id);
    let deg = 0;
    if (raw) {
      for (const other of raw) {
        if (subsetSet.has(other) && other !== id) {
          deg += 1;
        }
      }
    }
    inDegree.set(id, deg);
    if (deg > 0) {
      candidates.push(id);
    }
  }

  if (candidates.length === 0) {
    return [uniqueSorted[0]];
  }

  candidates.sort((a, b) => {
    const diff = (inDegree.get(b) ?? 0) - (inDegree.get(a) ?? 0);
    return diff !== 0 ? diff : compareIds(a, b);
  });

  let bestClique = [candidates[0]];

  for (const startId of candidates) {
    const clique = [startId];
    const startConflicts = conflictsByGuest.get(startId);

    for (const candidateId of candidates) {
      if (candidateId === startId) continue;
      if (!startConflicts || !startConflicts.has(candidateId)) continue;

      const candConflicts = conflictsByGuest.get(candidateId);
      if (!candConflicts) continue;

      let adjacentToAll = true;
      for (let i = 1; i < clique.length; i++) {
        if (!candConflicts.has(clique[i])) {
          adjacentToAll = false;
          break;
        }
      }
      if (adjacentToAll) {
        clique.push(candidateId);
      }
    }

    if (clique.length > bestClique.length) {
      bestClique = clique;
    }
  }

  return bestClique.sort(compareIds);
}

/**
 * @param {{
 *   check: string,
 *   required: number,
 *   available: number,
 *   message: string,
 *   guestIds?: Array<string>,
 *   largestCliqueSize?: number
 * }} spec
 */
function makeCheckResult(spec) {
  const deficit = Math.max(0, spec.required - spec.available);
  const status = deficit > 0 ? 'FAILED' : 'PASSED';
  return {
    check: spec.check,
    status,
    required: spec.required,
    available: spec.available,
    deficit,
    message: spec.message,
    ...(spec.guestIds !== undefined ? { guestIds: spec.guestIds } : {}),
    ...(spec.largestCliqueSize !== undefined ? { largestCliqueSize: spec.largestCliqueSize } : {}),
  };
}

/**
 * Run input validation (`IV-01`..`IV-06`) and sound feasibility pre-checks (`F1`–`F8`)
 * on an event snapshot (`ARCHITECTURE.md` §7.1).
 *
 * @param {{
 *   snapshot: object,
 *   baselineAssignments?: Array<import('@shaadi/domain').SeatAssignment>
 * }} params
 * @returns {{
 *   outcome: 'FEASIBLE'|'INFEASIBLE'|'INVALID_INPUT',
 *   feasible: boolean,
 *   inputErrors: Array<object>,
 *   checks: Array<object>,
 *   blockers: Array<object>,
 *   warnings: Array<object>,
 *   stats: object|null
 * }}
 */
export function checkFeasibility({ snapshot, baselineAssignments }) {
  const iv = validateEventSnapshot(snapshot);
  if (!iv.valid) {
    return {
      outcome: 'INVALID_INPUT',
      feasible: false,
      inputErrors: iv.errors,
      checks: [],
      blockers: [],
      warnings: [],
      stats: null,
    };
  }

  const canonical = canonicalizeSnapshot(snapshot);
  const tables = canonical.tables;
  const guests = canonical.guests;
  const resolvedBaseline = baselineAssignments ?? canonical.baselineAssignments ?? [];

  const lockAudit =
    resolvedBaseline.length > 0
      ? auditLockedAssignments({ snapshot: canonical, baselineAssignments: resolvedBaseline })
      : { validLocks: [], unlocked: [] };

  const lockedGuestIds = new Set(lockAudit.validLocks.map((a) => a.guestId));
  const lockedSeatsByTable = new Map();
  for (const lock of lockAudit.validLocks) {
    let set = lockedSeatsByTable.get(lock.tableId);
    if (!set) {
      set = new Set();
      lockedSeatsByTable.set(lock.tableId, set);
    }
    set.add(lock.seatNumber);
  }

  let capAll = 0;
  let wcAll = 0;
  let capWarm = 0;
  let wcWarm = 0;
  let wcNonWarm = 0;
  let warmTableCount = 0;
  let wheelchairTableCount = 0;

  for (const table of tables) {
    const lockedSet = lockedSeatsByTable.get(table.id);
    const lockedCount = lockedSet ? lockedSet.size : 0;
    let lockedWcSeats = 0;
    if (lockedSet && table.wheelchairSlots > 0) {
      for (const seat of lockedSet) {
        if (seat >= 1 && seat <= table.wheelchairSlots) {
          lockedWcSeats += 1;
        }
      }
    }

    const freeSeats = Math.max(0, table.capacity - lockedCount);
    const freeWcSeats = Math.max(0, table.wheelchairSlots - lockedWcSeats);

    capAll += freeSeats;
    wcAll += freeWcSeats;

    if (table.wheelchairSlots >= 1) {
      wheelchairTableCount += 1;
    }

    if (table.zone === TABLE_ZONE.WARM) {
      warmTableCount += 1;
      capWarm += freeSeats;
      wcWarm += freeWcSeats;
    } else {
      wcNonWarm += freeWcSeats;
    }
  }

  const confirmedAll = [];
  const confirmedWarmAll = [];
  const confirmedWcAll = [];

  const unplacedConfirmed = [];
  let unplacedW = 0;
  let unplacedH = 0;
  let unplacedWH = 0;
  let unplacedWonly = 0;

  for (const guest of guests) {
    if (guest.rsvpStatus !== RSVP_STATUS.CONFIRMED) continue;
    confirmedAll.push(guest);
    if (guest.requiresWarmSeating) confirmedWarmAll.push(guest);
    if (guest.requiresWheelchair) confirmedWcAll.push(guest);

    if (lockedGuestIds.has(guest.id)) continue;
    unplacedConfirmed.push(guest);
    if (guest.requiresWheelchair) unplacedW += 1;
    if (guest.requiresWarmSeating) unplacedH += 1;
    if (guest.requiresWheelchair && guest.requiresWarmSeating) {
      unplacedWH += 1;
    } else if (guest.requiresWheelchair) {
      unplacedWonly += 1;
    }
  }

  const { conflictsByGuest } = buildRelationshipIndexes(canonical.relationships);

  const f1 = makeCheckResult({
    check: FEASIBILITY_CHECK_ID.F1,
    required: unplacedConfirmed.length,
    available: capAll,
    message:
      unplacedConfirmed.length > capAll
        ? `Confirmed unplaced guests (${unplacedConfirmed.length}) exceed available seats (${capAll}).`
        : `Available seats (${capAll}) cover confirmed unplaced guests (${unplacedConfirmed.length}).`,
  });

  const f2 = makeCheckResult({
    check: FEASIBILITY_CHECK_ID.F2,
    required: unplacedW,
    available: wcAll,
    message:
      unplacedW > wcAll
        ? `Confirmed unplaced wheelchair guests (${unplacedW}) exceed available wheelchair seats (${wcAll}).`
        : `Available wheelchair seats (${wcAll}) cover confirmed unplaced wheelchair guests (${unplacedW}).`,
  });

  const f3 = makeCheckResult({
    check: FEASIBILITY_CHECK_ID.F3,
    required: unplacedH,
    available: capWarm,
    message:
      unplacedH > capWarm
        ? `Confirmed unplaced warm-seating guests (${unplacedH}) exceed available WARM seats (${capWarm}).`
        : `Available WARM seats (${capWarm}) cover confirmed unplaced warm-seating guests (${unplacedH}).`,
  });

  const f4 = makeCheckResult({
    check: FEASIBILITY_CHECK_ID.F4,
    required: unplacedWH,
    available: wcWarm,
    message:
      unplacedWH > wcWarm
        ? `Confirmed unplaced wheelchair+warm guests (${unplacedWH}) exceed available WARM wheelchair seats (${wcWarm}).`
        : `Available WARM wheelchair seats (${wcWarm}) cover confirmed unplaced wheelchair+warm guests (${unplacedWH}).`,
  });

  // Wheelchair users who do not need warmth take a warm seat only where it is the last wheelchair seat. More
  // of them than the warm tables have free wheelchair seats cannot sit there: that shortage belongs to F2 or
  // F4, and no warm seat would help.
  const overflowToWarm = Math.min(Math.max(0, unplacedWonly - wcNonWarm), Math.max(0, wcWarm - unplacedWH));
  const f5Required = unplacedH + overflowToWarm;
  const f5 = makeCheckResult({
    check: FEASIBILITY_CHECK_ID.F5,
    required: f5Required,
    available: capWarm,
    message:
      f5Required > capWarm
        ? `Warm-seating guests (${unplacedH}) plus wheelchair overflow into WARM tables (${overflowToWarm}) require ${f5Required} WARM seats, exceeding available WARM capacity (${capWarm}).`
        : `Available WARM capacity (${capWarm}) covers warm-seating demand plus wheelchair overflow (${f5Required}).`,
  });

  const cliqueAll = findGreedyConflictClique(
    confirmedAll.map((g) => g.id),
    conflictsByGuest,
  );
  const f6 = makeCheckResult({
    check: FEASIBILITY_CHECK_ID.F6,
    required: cliqueAll.length,
    available: tables.length,
    largestCliqueSize: cliqueAll.length,
    ...(cliqueAll.length > tables.length ? { guestIds: cliqueAll } : {}),
    message:
      cliqueAll.length > tables.length
        ? `Found mutually conflicting clique of ${cliqueAll.length} confirmed guests, exceeding ${tables.length} tables.`
        : `Largest conflict clique found has size ${cliqueAll.length} (<= ${tables.length} tables); no clique proof found (check is sound but incomplete).`,
  });

  const cliqueWarm = findGreedyConflictClique(
    confirmedWarmAll.map((g) => g.id),
    conflictsByGuest,
  );
  const f7 = makeCheckResult({
    check: FEASIBILITY_CHECK_ID.F7,
    required: cliqueWarm.length,
    available: warmTableCount,
    largestCliqueSize: cliqueWarm.length,
    ...(cliqueWarm.length > warmTableCount ? { guestIds: cliqueWarm } : {}),
    message:
      cliqueWarm.length > warmTableCount
        ? `Found mutually conflicting clique of ${cliqueWarm.length} warm-requiring guests, exceeding ${warmTableCount} WARM tables.`
        : `Largest warm-guest conflict clique found has size ${cliqueWarm.length} (<= ${warmTableCount} WARM tables); no clique proof found (check is sound but incomplete).`,
  });

  const cliqueWc = findGreedyConflictClique(
    confirmedWcAll.map((g) => g.id),
    conflictsByGuest,
  );
  const f8 = makeCheckResult({
    check: FEASIBILITY_CHECK_ID.F8,
    required: cliqueWc.length,
    available: wheelchairTableCount,
    largestCliqueSize: cliqueWc.length,
    ...(cliqueWc.length > wheelchairTableCount ? { guestIds: cliqueWc } : {}),
    message:
      cliqueWc.length > wheelchairTableCount
        ? `Found mutually conflicting clique of ${cliqueWc.length} wheelchair guests, exceeding ${wheelchairTableCount} wheelchair-capable tables.`
        : `Largest wheelchair-guest conflict clique found has size ${cliqueWc.length} (<= ${wheelchairTableCount} wheelchair tables); no clique proof found (check is sound but incomplete).`,
  });

  const checks = [f1, f2, f3, f4, f5, f6, f7, f8];
  const blockers = checks
    .filter((c) => c.status === 'FAILED')
    .map((c) => ({
      check: c.check,
      required: c.required,
      available: c.available,
      deficit: c.deficit,
      ...(c.guestIds ? { guestIds: c.guestIds } : {}),
    }));

  const feasible = blockers.length === 0;
  const outcome = feasible ? 'FEASIBLE' : 'INFEASIBLE';

  // Non-blocking warnings
  const warnings = [];
  const capacitySummary = computeEventCapacitySummary(tables);
  const demandSummary = computeGuestDemandSummary(guests);

  if (confirmedAll.length === 0) {
    warnings.push({
      code: FEASIBILITY_WARNING_CODE.NO_CONFIRMED_GUESTS,
      message: 'Event has zero confirmed guests; optimization will produce an empty seating plan.',
    });
  }

  const spareSeats = capAll - unplacedConfirmed.length;
  if (spareSeats >= 0 && demandSummary.pendingCount > spareSeats) {
    warnings.push({
      code: FEASIBILITY_WARNING_CODE.PENDING_DEMAND_EXCEEDS_SPARE,
      details: { category: 'SEATS' },
      required: demandSummary.pendingCount,
      available: spareSeats,
      message: `Pending guests (${demandSummary.pendingCount}) exceed spare seat capacity (${spareSeats}).`,
    });
  }

  const spareWarm = capWarm - f5Required;
  if (spareWarm >= 0 && demandSummary.pendingWarm > spareWarm) {
    warnings.push({
      code: FEASIBILITY_WARNING_CODE.PENDING_DEMAND_EXCEEDS_SPARE,
      details: { category: 'WARM_SEATS' },
      required: demandSummary.pendingWarm,
      available: spareWarm,
      message: `Pending warm-seating guests (${demandSummary.pendingWarm}) exceed spare WARM capacity (${spareWarm}).`,
    });
  }

  const spareWc = wcAll - unplacedW;
  if (spareWc >= 0 && demandSummary.pendingWheelchair > spareWc) {
    warnings.push({
      code: FEASIBILITY_WARNING_CODE.PENDING_DEMAND_EXCEEDS_SPARE,
      details: { category: 'WHEELCHAIR_SEATS' },
      required: demandSummary.pendingWheelchair,
      available: spareWc,
      message: `Pending wheelchair guests (${demandSummary.pendingWheelchair}) exceed spare wheelchair capacity (${spareWc}).`,
    });
  }

  if (tables.length > 0) {
    const confirmedIdSet = new Set(confirmedAll.map((g) => g.id));
    const highDegreeIds = [];
    for (const guest of confirmedAll) {
      const conflicts = conflictsByGuest.get(guest.id);
      if (!conflicts) continue;
      let deg = 0;
      for (const other of conflicts) {
        if (confirmedIdSet.has(other)) deg += 1;
      }
      if (deg >= tables.length) {
        highDegreeIds.push(guest.id);
      }
    }
    if (highDegreeIds.length > 0) {
      warnings.push({
        code: FEASIBILITY_WARNING_CODE.HIGH_CONFLICT_DEGREE,
        guestIds: highDegreeIds.sort(compareIds),
        message: `${highDegreeIds.length} confirmed guest(s) have conflict degree >= number of tables (${tables.length}).`,
      });
    }
  }

  const warmDesire = confirmedWarmAll.length + demandSummary.confirmedWarmPreference;
  if (warmDesire > capacitySummary.warmCapacity) {
    warnings.push({
      code: FEASIBILITY_WARNING_CODE.WARM_PREFERENCE_DEMAND_EXCEEDS_SUPPLY,
      required: warmDesire,
      available: capacitySummary.warmCapacity,
      message: `Total WARM demand (required ${confirmedWarmAll.length} + preferred ${demandSummary.confirmedWarmPreference} = ${warmDesire}) exceeds WARM capacity (${capacitySummary.warmCapacity}).`,
    });
  }

  return {
    outcome,
    feasible,
    inputErrors: [],
    checks,
    blockers,
    warnings,
    stats: {
      capacity: capacitySummary,
      demand: demandSummary,
      lockedCount: lockAudit.validLocks.length,
      unlocked: lockAudit.unlocked,
      unplacedConfirmed: unplacedConfirmed.length,
    },
  };
}
