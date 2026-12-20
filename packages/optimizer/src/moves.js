/**
 * Phase 2 move operators (`ARCHITECTURE.md` §8.4): relocate, swap and family-block.
 * Generators only *propose* a move into a reusable `Move`; legality is decided by
 * `legality.js` (fast pre-screen + constraint registry) and nothing is applied here.
 * All randomness comes from the seeded PRNG passed in.
 */

/** Move kinds (indices into statistics arrays). */
export const MOVE_KIND = Object.freeze({
  RELOCATE: 0,
  SWAP: 1,
  FAMILY_BLOCK: 2,
});

export const MOVE_KIND_NAMES = Object.freeze(['relocate', 'swap', 'familyBlock']);

/** Probability of steering a move towards a family member's or friend's table. */
const AFFINITY_TARGET_PROBABILITY = 0.5;

/** Probability that a family-block move targets a table already holding family members. */
const FAMILY_CONSOLIDATE_PROBABILITY = 0.7;

/**
 * Choose a destination table different from `from`: with probability 0.5 the table of a random
 * family member or friend of `g` (guided move), otherwise a uniformly random other table.
 * @param {import('./state.js').SolverState} state
 * @param {import('./prng.js').Mulberry32} rng
 * @param {number} g
 * @param {number} from
 * @returns {number} Table index, or -1 when there is no other table.
 */
export function pickTargetTable(state, rng, g, from) {
  const m = state.model;
  if (m.T < 2) return -1;
  const affinity = m.affinity[g];
  if (affinity.length > 0 && rng.next() < AFFINITY_TARGET_PROBABILITY) {
    const partner = affinity[rng.nextInt(affinity.length)];
    const t = state.tableOf[partner];
    if (t >= 0 && t !== from) return t;
  }
  let t = rng.nextInt(m.T - 1);
  if (t >= from) t += 1;
  return t;
}

/**
 * Relocate: move one unlocked guest to another table.
 * @param {import('./state.js').SolverState} state
 * @param {import('./prng.js').Mulberry32} rng
 * @param {import('./state.js').Move} move
 * @returns {boolean} `false` when no candidate could be proposed.
 */
export function proposeRelocate(state, rng, move) {
  const m = state.model;
  if (m.movable.length === 0 || m.T < 2) return false;
  const g = m.movable[rng.nextInt(m.movable.length)];
  const from = state.tableOf[g];
  const to = pickTargetTable(state, rng, g, from);
  if (to < 0 || to === from) return false;
  move.reset(MOVE_KIND.RELOCATE).add(g, to);
  return true;
}

/**
 * Swap: exchange two unlocked guests seated at different tables.
 * @param {import('./state.js').SolverState} state
 * @param {import('./prng.js').Mulberry32} rng
 * @param {import('./state.js').Move} move
 * @returns {boolean}
 */
export function proposeSwap(state, rng, move) {
  const m = state.model;
  if (m.movable.length < 2 || m.T < 2) return false;
  const g = m.movable[rng.nextInt(m.movable.length)];
  const a = state.tableOf[g];
  const b = pickTargetTable(state, rng, g, a);
  if (b < 0 || b === a) return false;
  const list = state.members[b];
  if (list.length === 0) return false;
  const h = list[rng.nextInt(list.length)];
  if (m.locked[h]) return false;
  move.reset(MOVE_KIND.SWAP).add(g, b).add(h, a);
  return true;
}

/**
 * Family-block: take the unlocked members `S` of one family seated together at table `a` and
 * move them to table `b` (preferably a table holding other members of the family). If `b`
 * lacks room for all of `S`, swap with an equal-size random set of unlocked non-family guests
 * from `b` (`ARCHITECTURE.md` §8.4).
 *
 * @param {import('./state.js').SolverState} state
 * @param {import('./prng.js').Mulberry32} rng
 * @param {import('./state.js').Move} move
 * @param {Int32Array} scratchA Scratch buffer of length >= model.maxCap.
 * @param {Int32Array} scratchB Scratch buffer of length >= model.maxCap.
 * @returns {boolean}
 */
export function proposeFamilyBlock(state, rng, move, scratchA, scratchB) {
  const m = state.model;
  if (m.F === 0 || m.T < 2) return false;
  const f = rng.nextInt(m.F);
  const members = m.familyMembers[f];
  const anchor = members[rng.nextInt(members.length)];
  if (m.locked[anchor]) return false;
  const a = state.tableOf[anchor];

  let sCount = 0;
  for (let i = 0; i < members.length; i++) {
    const g = members[i];
    if (state.tableOf[g] === a && !m.locked[g]) {
      scratchA[sCount] = g;
      sCount += 1;
    }
  }

  let b = -1;
  if (rng.next() < FAMILY_CONSOLIDATE_PROBABILITY) {
    const start = rng.nextInt(members.length);
    for (let k = 0; k < members.length; k++) {
      const t = state.tableOf[members[(start + k) % members.length]];
      if (t >= 0 && t !== a) {
        b = t;
        break;
      }
    }
  }
  if (b < 0) {
    b = rng.nextInt(m.T - 1);
    if (b >= a) b += 1;
  }

  move.reset(MOVE_KIND.FAMILY_BLOCK);
  for (let i = 0; i < sCount; i++) move.add(scratchA[i], b);
  const free = m.cap[b] - state.count[b];
  if (sCount <= free) return true;

  let cCount = 0;
  const list = state.members[b];
  for (let i = 0; i < list.length; i++) {
    const h = list[i];
    if (!m.locked[h] && m.family[h] !== f) {
      scratchB[cCount] = h;
      cCount += 1;
    }
  }
  if (cCount < sCount) return false;
  for (let i = 0; i < sCount; i++) {
    const j = i + rng.nextInt(cCount - i);
    const tmp = scratchB[i];
    scratchB[i] = scratchB[j];
    scratchB[j] = tmp;
    move.add(scratchB[i], a);
  }
  return true;
}

/**
 * Cumulative thresholds for sampling move kinds from `moveMix`.
 * @param {{ relocate: number, swap: number, familyBlock: number }} moveMix
 * @returns {Float64Array}
 */
export function moveKindThresholds(moveMix) {
  const total = moveMix.relocate + moveMix.swap + moveMix.familyBlock;
  return Float64Array.from([moveMix.relocate / total, (moveMix.relocate + moveMix.swap) / total, 1]);
}

/**
 * Propose a move of a kind sampled from `thresholds`.
 * @param {import('./state.js').SolverState} state
 * @param {import('./prng.js').Mulberry32} rng
 * @param {import('./state.js').Move} move
 * @param {Float64Array} thresholds
 * @param {Int32Array} scratchA
 * @param {Int32Array} scratchB
 * @returns {number} The sampled kind, or `-1 - kind` when no candidate could be proposed.
 */
export function proposeMove(state, rng, move, thresholds, scratchA, scratchB) {
  const r = rng.next();
  const kind = r < thresholds[0] ? MOVE_KIND.RELOCATE : r < thresholds[1] ? MOVE_KIND.SWAP : MOVE_KIND.FAMILY_BLOCK;
  let ok;
  if (kind === MOVE_KIND.RELOCATE) ok = proposeRelocate(state, rng, move);
  else if (kind === MOVE_KIND.SWAP) ok = proposeSwap(state, rng, move);
  else ok = proposeFamilyBlock(state, rng, move, scratchA, scratchB);
  return ok ? kind : -1 - kind;
}
