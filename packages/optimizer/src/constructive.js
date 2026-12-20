import { LEGALITY, blockingConstraintCounts, fastLegality, registryViolation } from './legality.js';
import { Move, UNPLACED, moveCapacity } from './state.js';

/** Greedy passes (first pass + squeaky-wheel re-orderings) before falling back to backtracking. */
export const MAX_GREEDY_PASSES = 4;

/**
 * Fast check: can the *unplaced* guest `g` be seated at table `t` in the current state?
 * Same rules as `fastLegality` for a single placement (capacity, available wheelchair seats,
 * warm zone, conflicts); used for option counting only.
 * @param {import('./state.js').SolverState} state
 * @param {number} g
 * @param {number} t
 * @returns {boolean}
 */
export function canSeat(state, g, t) {
  const m = state.model;
  if (state.count[t] >= m.cap[t]) return false;
  if (m.isWc[g] && state.wcCount[t] >= m.availWc[t]) return false;
  if (m.isWarm[g] && !m.warmTable[t]) return false;
  const conf = m.conflicts[g];
  for (let k = 0; k < conf.length; k++) {
    if (state.tableOf[conf[k]] === t) return false;
  }
  return true;
}

/**
 * Number of tables where unplaced guest `g` can currently be seated, counting at most `limit`.
 * @param {import('./state.js').SolverState} state
 * @param {number} g
 * @param {number} limit
 * @returns {number}
 */
export function countOptions(state, g, limit = Infinity) {
  const m = state.model;
  const tables = m.candidateTables[m.guestClass[g]];
  let count = 0;
  for (let i = 0; i < tables.length; i++) {
    if (canSeat(state, g, tables[i])) {
      count += 1;
      if (count >= limit) return count;
    }
  }
  return count;
}

/**
 * Feasible tables for unplaced guest `g`, best first: greedy construction score (all weighted
 * preferences except SP-04, which is meaningless on a partial plan), then more free seats,
 * then table ID order.
 * @param {import('./state.js').SolverState} state
 * @param {number} g
 * @param {Move} move
 * @returns {Array<{ t: number, score: number, free: number }>}
 */
export function rankPlacements(state, g, move) {
  const m = state.model;
  const tables = m.candidateTables[m.guestClass[g]];
  const options = [];
  for (let i = 0; i < tables.length; i++) {
    const t = tables[i];
    if (!canSeat(state, g, t)) continue;
    move.reset().add(g, t);
    const score = state.evaluate(move, m.constructionObjective);
    options.push({ t, score, free: m.cap[t] - state.count[t] });
  }
  state.propValid = false;
  options.sort((x, y) => y.score - x.score || y.free - x.free || x.t - y.t);
  return options;
}

/**
 * Seat `g` at its best registry-confirmed table.
 * @returns {boolean}
 */
function placeBest(state, g, move, stats) {
  const options = rankPlacements(state, g, move);
  for (const option of options) {
    move.reset().add(g, option.t);
    if (registryViolation(state, move)) {
      stats.registryRejections += 1;
      continue;
    }
    state.apply(move);
    return true;
  }
  return false;
}

/**
 * Guests whose single eviction from table `t` would let `g` sit there (unlocked only),
 * least-constrained first. Empty when `t` needs more than one eviction.
 * @param {import('./state.js').SolverState} state
 * @param {number} g
 * @param {number} t
 * @param {number} exclude Guest that must not be evicted (-1 for none).
 * @returns {Array<number>}
 */
export function evictionCandidates(state, g, t, exclude) {
  const m = state.model;
  let conflictGuest = -1;
  let conflictCount = 0;
  const conf = m.conflicts[g];
  for (let k = 0; k < conf.length; k++) {
    if (state.tableOf[conf[k]] === t) {
      conflictCount += 1;
      conflictGuest = conf[k];
    }
  }
  if (conflictCount >= 2) return [];
  const wcFull = m.isWc[g] === 1 && state.wcCount[t] >= m.availWc[t];
  if (conflictCount === 1) {
    if (m.locked[conflictGuest] || conflictGuest === exclude) return [];
    if (wcFull && !m.isWc[conflictGuest]) return [];
    return [conflictGuest];
  }
  const capFull = state.count[t] >= m.cap[t];
  if (!capFull && !wcFull) return [];
  const list = [];
  for (const x of state.members[t]) {
    if (m.locked[x] || x === exclude) continue;
    if (wcFull && !m.isWc[x]) continue;
    list.push(x);
  }
  list.sort(
    (x, y) => m.guestClass[y] - m.guestClass[x] || m.conflicts[x].length - m.conflicts[y].length || x - y,
  );
  return list;
}

/**
 * Best legal destination for the last mover of a compound move (`prefix` + `(guest → dest)`).
 * @returns {number} Destination table or -1.
 */
function bestCompletion(state, move, prefix, guest, excludeA, excludeB) {
  const m = state.model;
  const tables = m.candidateTables[m.guestClass[guest]];
  let bestTable = -1;
  let bestScore = -Infinity;
  for (let i = 0; i < tables.length; i++) {
    const dest = tables[i];
    if (dest === excludeA || dest === excludeB) continue;
    move.reset();
    move.add(guest, dest);
    for (const [pg, pt] of prefix) move.add(pg, pt);
    if (fastLegality(state, move) !== LEGALITY.LEGAL) continue;
    const score = state.evaluate(move, m.constructionObjective);
    if (score > bestScore) {
      bestScore = score;
      bestTable = dest;
    }
  }
  state.propValid = false;
  return bestTable;
}

/**
 * Apply a compound move after registry confirmation.
 * @returns {boolean}
 */
function applyCompound(state, move, movers, stats) {
  move.reset();
  for (const [g, t] of movers) move.add(g, t);
  if (fastLegality(state, move) !== LEGALITY.LEGAL || registryViolation(state, move)) {
    stats.registryRejections += 1;
    return false;
  }
  state.apply(move);
  return true;
}

/**
 * Bounded repair for an unplaced guest `g` with no feasible table (`ARCHITECTURE.md` §8.3 step 4):
 * (a) evict one unlocked guest `x` from a table that would then admit `g` and relocate `x`;
 * (b) two-step chain: `x` displaces `y` at a third table and `y` moves to a free table.
 * Every candidate `(table, evictee)` evaluation consumes one step of `budget`.
 * @returns {boolean} Whether `g` was seated.
 */
export function repairGuest(state, g, move, budget, stats) {
  const m = state.model;
  const tablesG = m.candidateTables[m.guestClass[g]];

  for (let i = 0; i < tablesG.length; i++) {
    const t = tablesG[i];
    for (const x of evictionCandidates(state, g, t, -1)) {
      if (budget.remaining <= 0) return false;
      budget.remaining -= 1;
      stats.repairSteps += 1;
      const dest = bestCompletion(state, move, [[g, t]], x, t, -1);
      if (dest >= 0 && applyCompound(state, move, [[x, dest], [g, t]], stats)) {
        stats.evictionRepairs += 1;
        return true;
      }
    }
  }

  for (let i = 0; i < tablesG.length; i++) {
    const t = tablesG[i];
    for (const x of evictionCandidates(state, g, t, -1)) {
      const tablesX = m.candidateTables[m.guestClass[x]];
      for (let j = 0; j < tablesX.length; j++) {
        const t2 = tablesX[j];
        if (t2 === t) continue;
        for (const y of evictionCandidates(state, x, t2, g)) {
          if (budget.remaining <= 0) return false;
          budget.remaining -= 1;
          stats.repairSteps += 1;
          const dest = bestCompletion(state, move, [[x, t2], [g, t]], y, t, t2);
          if (dest >= 0 && applyCompound(state, move, [[y, dest], [x, t2], [g, t]], stats)) {
            stats.chainRepairs += 1;
            return true;
          }
        }
      }
    }
  }
  return false;
}

/**
 * One most-constrained-first greedy pass. `tiers` are processed in order; inside a tier the
 * guest with the fewest feasible tables is placed next (dynamic minimum-remaining-values),
 * ties broken by tier order (static priority, `ARCHITECTURE.md` §8.3).
 * @returns {Array<{ guest: number, blocking: Record<string, number> }>} Guests left unplaced.
 */
function greedyPass(state, tiers, move, budget, stats) {
  const stuck = [];
  for (const tier of tiers) {
    const unplaced = tier.filter((g) => state.tableOf[g] === UNPLACED);
    while (unplaced.length > 0) {
      let bestIndex = -1;
      let bestCount = Infinity;
      for (let i = 0; i < unplaced.length; i++) {
        const c = countOptions(state, unplaced[i], bestCount);
        if (c < bestCount) {
          bestCount = c;
          bestIndex = i;
          if (c === 0) break;
        }
      }
      const g = unplaced[bestIndex];
      unplaced.splice(bestIndex, 1);
      if (bestCount > 0 && placeBest(state, g, move, stats)) {
        stats.directPlacements += 1;
        continue;
      }
      if (repairGuest(state, g, move, budget, stats)) continue;
      stuck.push({ guest: g, blocking: blockingConstraintCounts(state, g) });
    }
  }
  return stuck;
}

/**
 * Bounded depth-first backtracking with minimum-remaining-values ordering, forward checking
 * and symmetry breaking over interchangeable empty tables. `budget.nodes` bounds the number of
 * placements tried; `budget.exhausted` is set when that bound cut the search short. A `false`
 * result with `budget.exhausted === false` means the whole (symmetry-reduced) search space was
 * explored: no complete assignment exists for the pinned locks.
 * @returns {boolean}
 */
function backtrack(state, unplaced, move, budget, stats) {
  if (unplaced.length === 0) return true;
  const m = state.model;
  let bestIndex = -1;
  let bestCount = Infinity;
  for (let i = 0; i < unplaced.length; i++) {
    const c = countOptions(state, unplaced[i], bestCount);
    if (c < bestCount) {
      bestCount = c;
      bestIndex = i;
      if (c === 0) return false;
    }
  }
  const g = unplaced[bestIndex];
  const last = unplaced.length - 1;
  unplaced[bestIndex] = unplaced[last];
  unplaced.pop();

  let found = false;
  const options = rankPlacements(state, g, move);
  const triedEmpty = new Set();
  for (const option of options) {
    const t = option.t;
    if (state.count[t] === 0) {
      const signature = `${m.cap[t]}|${m.availWc[t]}|${m.zone[t]}`;
      if (triedEmpty.has(signature)) continue;
      triedEmpty.add(signature);
    }
    if (budget.nodes <= 0) {
      budget.exhausted = true;
      break;
    }
    budget.nodes -= 1;
    stats.backtrackNodes += 1;
    move.reset().add(g, t);
    if (registryViolation(state, move)) {
      stats.registryRejections += 1;
      continue;
    }
    state.apply(move);
    if (backtrack(state, unplaced, move, budget, stats)) {
      found = true;
      break;
    }
    move.reset().add(g, UNPLACED);
    state.apply(move);
  }

  if (!found) {
    if (bestIndex === last) {
      unplaced.push(g);
    } else {
      unplaced.push(unplaced[bestIndex]);
      unplaced[bestIndex] = g;
    }
  }
  return found;
}

/**
 * @typedef {Object} ConstructionResult
 * @property {boolean} success
 * @property {Array<{ guest: number, blocking: Record<string, number> }>} unplaced  Best greedy pass's leftovers (on failure).
 * @property {Object} stats
 */

/**
 * Phase 1 — constructive initialization (`ARCHITECTURE.md` §8.3). The state must already hold
 * the base placements (valid locks and, in INCREMENTAL mode, retained baseline assignments).
 *
 * 1. Greedy most-constrained-first placement of `queue` with bounded eviction/chain repair.
 * 2. Up to `MAX_GREEDY_PASSES - 1` squeaky-wheel re-runs that place previously stuck guests first.
 * 3. Bounded exhaustive backtracking over all unlocked guests from the locks-only state.
 *
 * Never seats a guest illegally and never drops one silently: on failure the state is restored to
 * the base and the unplaceable guests (with blocking constraints) are reported;
 * `stats.backtrackBudgetExhausted` tells whether the node budget (`maxRepairSteps`) cut the final
 * search short or the search space was fully explored.
 *
 * @param {import('./state.js').SolverState} state
 * @param {{ queue: Array<number>, maxRepairSteps: number }} params
 * @returns {ConstructionResult}
 */
export function constructAssignment(state, { queue, maxRepairSteps }) {
  const m = state.model;
  const move = new Move(moveCapacity(m));
  const stats = {
    passes: 0,
    directPlacements: 0,
    evictionRepairs: 0,
    chainRepairs: 0,
    repairSteps: 0,
    backtrackNodes: 0,
    usedBacktracking: false,
    backtrackBudgetExhausted: false,
    registryRejections: 0,
  };
  const baseTableOf = state.snapshotTableOf();
  const budget = { remaining: maxRepairSteps };
  const byRank = (a, b) => m.staticRank[a] - m.staticRank[b];
  const rest = [...queue].sort(byRank);
  const promoted = [];
  let best = null;

  for (let pass = 0; pass < MAX_GREEDY_PASSES; pass++) {
    state.load(baseTableOf); // identical starting state (and member order) for every pass
    stats.passes += 1;
    const promotedSet = new Set(promoted);
    const tiers = promoted.length > 0 ? [promoted, rest.filter((g) => !promotedSet.has(g))] : [rest];
    const stuck = greedyPass(state, tiers, move, budget, stats);
    if (stuck.length === 0) return { success: true, unplaced: [], stats };
    if (best === null || stuck.length < best.length) best = stuck;
    if (budget.remaining <= 0) break;
    for (const s of stuck) if (!promotedSet.has(s.guest)) promoted.push(s.guest);
  }

  // Fallback: bounded backtracking over every unlocked guest, starting from the locks only.
  const lockedOnly = new Int32Array(m.G).fill(UNPLACED);
  for (const g of m.lockedGuests) lockedOnly[g] = m.lockedTable[g];
  state.load(lockedOnly);
  stats.usedBacktracking = true;
  const variables = Array.from(m.movable).sort(byRank);
  const nodeBudget = { nodes: maxRepairSteps, exhausted: false };
  const found = backtrack(state, variables, move, nodeBudget, stats);
  stats.backtrackBudgetExhausted = nodeBudget.exhausted;
  if (found) return { success: true, unplaced: [], stats };
  state.load(baseTableOf);
  return { success: false, unplaced: best ?? [], stats };
}
