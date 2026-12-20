import { DOMAIN_LIMITS, InternalInvariantError, SOFT_PREFERENCE_ID } from '@shaadi/domain';

const TAU = DOMAIN_LIMITS.MIN_COMFORTABLE_FILL;

/** Sentinel in `SolverState.newTable`: the guest is not part of the move being processed. */
export const NO_CHANGE = -2;

/** Table index meaning "not seated" (only used during construction and repair). */
export const UNPLACED = -1;

/**
 * SP-04 per-table term, identical arithmetic to the validator (`min(1, (n / capacity) / τ)`).
 * @param {number} n
 * @param {number} capacity
 * @returns {number}
 */
export function utilizationTerm(n, capacity) {
  return n > 0 ? Math.min(1, n / capacity / TAU) : 0;
}

/**
 * SP-01 per-family cohesion, identical arithmetic to the validator.
 * @param {number} pairs
 * @param {number} ideal
 * @returns {number}
 */
export function familyCohesion(pairs, ideal) {
  return ideal === 0 ? 1 : Math.min(1, pairs / ideal);
}

/**
 * @param {number} n
 * @returns {number}
 */
function pairCount(n) {
  return (n * (n - 1)) / 2;
}

/**
 * A table-level move: a list of `(guest, targetTable)` pairs applied atomically.
 * `targetTable = UNPLACED` removes a guest (construction/repair only).
 */
export class Move {
  /**
   * @param {number} capacity Maximum number of movers.
   */
  constructor(capacity) {
    this.kind = 0;
    this.n = 0;
    this.guests = new Int32Array(capacity);
    this.to = new Int32Array(capacity);
  }

  /**
   * @param {number} kind
   * @returns {this}
   */
  reset(kind = 0) {
    this.kind = kind;
    this.n = 0;
    return this;
  }

  /**
   * @param {number} guest
   * @param {number} table
   * @returns {this}
   */
  add(guest, table) {
    this.guests[this.n] = guest;
    this.to[this.n] = table;
    this.n += 1;
    return this;
  }
}

/**
 * Maximum number of movers any operator can produce for a model.
 * @param {import('./model.js').SolverModel} model
 * @returns {number}
 */
export function moveCapacity(model) {
  return Math.max(8, 2 * model.maxCap + 4);
}

/**
 * Mutable, index-based solver state (`ARCHITECTURE.md` §8.4): per-table member lists and
 * counts, wheelchair counts, per-family table counts and the raw accumulators of the
 * incremental `SP-01`..`SP-05` scores. The immutable input lives in `model`.
 *
 * Bookkeeping guarantees (checked by `verify()`):
 * - every guest index has at most one table (`tableOf`) and appears in exactly that table's
 *   member list (HC-05 once complete; only confirmed guests exist in the model, HC-06);
 * - counts never exceed capacity / available wheelchair seats when moves are legality-checked
 *   (HC-01/HC-03 at table level, which makes HC-07 seat numbering always possible).
 */
export class SolverState {
  /**
   * @param {import('./model.js').SolverModel} model
   */
  constructor(model) {
    this.model = model;
    const { G, T, F } = model;
    this.tableOf = new Int32Array(G).fill(UNPLACED);
    /** @type {Array<Array<number>>} */
    this.members = Array.from({ length: T }, () => []);
    /** @type {Array<Array<string>>} Guest IDs parallel to `members` (constraint-registry input). */
    this.memberIds = Array.from({ length: T }, () => []);
    this.memberPos = new Int32Array(G).fill(-1);
    this.count = new Int32Array(T);
    this.wcCount = new Int32Array(T);
    this.famCount = new Int32Array(F * T);
    this.famPairs = new Float64Array(F);
    this.famCoh = new Float64Array(F);
    this.placed = 0;

    this.famWeighted = 0;
    this.friendMatched = 0;
    this.zoneMatched = 0;
    this.utilSum = 0;
    this.usedTables = 0;
    this.stable = 0;

    const cap = moveCapacity(model);
    // Scratch buffers shared by legality checks and evaluation (always reset after use).
    this.newTable = new Int32Array(G).fill(NO_CHANGE);
    this.tDelta = new Int32Array(T);
    this.tWcDelta = new Int32Array(T);
    this.touchedT = new Int32Array(2 * cap);
    this.touchedTCount = 0;
    this.ftKey = new Int32Array(2 * cap);
    this.ftDelta = new Int32Array(2 * cap);
    this.ftCount = 0;

    // Proposal written by evaluate() and consumed by commit().
    this.propValid = false;
    this.propFamWeighted = 0;
    this.propFriendMatched = 0;
    this.propZoneMatched = 0;
    this.propUtilSum = 0;
    this.propUsedTables = 0;
    this.propStable = 0;
    this.propTotal = 0;
    this.propFamCount = 0;
    this.propFamIdx = new Int32Array(cap);
    this.propFamPairs = new Float64Array(cap);
    this.propFamCoh = new Float64Array(cap);

    this.recomputeAccumulators();
  }

  /** Remove every guest (locks included) and reset the accumulators. */
  clear() {
    const { G, T } = this.model;
    this.tableOf.fill(UNPLACED);
    this.memberPos.fill(-1);
    for (let t = 0; t < T; t++) {
      this.members[t].length = 0;
      this.memberIds[t].length = 0;
    }
    this.count.fill(0);
    this.wcCount.fill(0);
    this.famCount.fill(0);
    this.placed = 0;
    this.newTable.fill(NO_CHANGE, 0, G);
    this.recomputeAccumulators();
  }

  /**
   * Low-level membership insert (no legality check, no accumulator update).
   * @param {number} g
   * @param {number} t
   */
  _add(g, t) {
    const m = this.model;
    const list = this.members[t];
    this.memberPos[g] = list.length;
    list.push(g);
    this.memberIds[t].push(m.guestIds[g]);
    this.tableOf[g] = t;
    this.count[t] += 1;
    if (m.isWc[g]) this.wcCount[t] += 1;
    const f = m.family[g];
    if (f >= 0) this.famCount[f * m.T + t] += 1;
    this.placed += 1;
  }

  /**
   * Low-level membership removal (O(1) swap-remove).
   * @param {number} g
   */
  _remove(g) {
    const m = this.model;
    const t = this.tableOf[g];
    const list = this.members[t];
    const ids = this.memberIds[t];
    const pos = this.memberPos[g];
    const last = list.length - 1;
    if (pos !== last) {
      const movedGuest = list[last];
      list[pos] = movedGuest;
      ids[pos] = ids[last];
      this.memberPos[movedGuest] = pos;
    }
    list.pop();
    ids.pop();
    this.memberPos[g] = -1;
    this.tableOf[g] = UNPLACED;
    this.count[t] -= 1;
    if (m.isWc[g]) this.wcCount[t] -= 1;
    const f = m.family[g];
    if (f >= 0) this.famCount[f * m.T + t] -= 1;
    this.placed -= 1;
  }

  /**
   * Replace the whole assignment with `tableOf` (UNPLACED entries allowed) and recompute
   * all accumulators from scratch. Member lists are rebuilt in guest-index order.
   * @param {Int32Array|Array<number>} tableOf
   */
  load(tableOf) {
    this.clear();
    for (let g = 0; g < this.model.G; g++) {
      const t = tableOf[g];
      if (t >= 0) this._add(g, t);
    }
    this.recomputeAccumulators();
  }

  /** @returns {Int32Array} Copy of the current table per guest. */
  snapshotTableOf() {
    return Int32Array.from(this.tableOf);
  }

  /** Recompute every incremental accumulator from the current membership (drift reset). */
  recomputeAccumulators() {
    const m = this.model;
    const { G, T, F } = m;
    let famWeighted = 0;
    for (let f = 0; f < F; f++) {
      let pairs = 0;
      const base = f * T;
      for (let t = 0; t < T; t++) {
        const n = this.famCount[base + t];
        if (n >= 2) pairs += pairCount(n);
      }
      this.famPairs[f] = pairs;
      this.famCoh[f] = familyCohesion(pairs, m.famIdeal[f]);
      famWeighted += m.famK[f] * this.famCoh[f];
    }
    this.famWeighted = famWeighted;

    let friendMatched = 0;
    let zoneMatched = 0;
    let stable = 0;
    for (let g = 0; g < G; g++) {
      const tg = this.tableOf[g];
      if (tg < 0) continue;
      const fi = m.friendIdx[g];
      const fw = m.friendW[g];
      for (let k = 0; k < fi.length; k++) {
        const h = fi[k];
        if (h > g && this.tableOf[h] === tg) friendMatched += fw[k];
      }
      if (m.prefZone[g] >= 0 && m.zone[tg] === m.prefZone[g]) zoneMatched += 1;
      if (m.inR[g] && m.baseTable[g] === tg) stable += 1;
    }
    this.friendMatched = friendMatched;
    this.zoneMatched = zoneMatched;
    this.stable = stable;

    let utilSum = 0;
    let used = 0;
    for (let t = 0; t < T; t++) {
      const n = this.count[t];
      if (n > 0) {
        used += 1;
        utilSum += utilizationTerm(n, m.cap[t]);
      }
    }
    this.utilSum = utilSum;
    this.usedTables = used;
    this.propValid = false;
  }

  /**
   * Combine raw accumulators into the normalized `[0, 100]` total (mirrors `combineScores`,
   * `PROJECT_REQUIREMENTS.md` §3.1). SP-05 uses the table-level stability proxy
   * `sameTable / |R|`, which equals the validator's value when Phase 3 keeps baseline seats.
   * @param {import('./model.js').Objective} objective
   * @param {number} famWeighted
   * @param {number} friendMatched
   * @param {number} zoneMatched
   * @param {number} utilSum
   * @param {number} usedTables
   * @param {number} stable
   * @returns {number}
   */
  combine(objective, famWeighted, friendMatched, zoneMatched, utilSum, usedTables, stable) {
    const m = this.model;
    const w = objective.weights;
    let weightedSum = 0;
    let weightSum = 0;
    if (w[0] > 0) {
      weightSum += w[0];
      weightedSum += w[0] * (m.K > 0 ? famWeighted / m.K : 0);
    }
    if (w[1] > 0) {
      weightSum += w[1];
      weightedSum += w[1] * (m.W2 > 0 ? friendMatched / m.W2 : 0);
    }
    if (w[2] > 0) {
      weightSum += w[2];
      weightedSum += w[2] * (m.P > 0 ? zoneMatched / m.P : 0);
    }
    if (w[3] > 0 && usedTables > 0) {
      weightSum += w[3];
      weightedSum += w[3] * (utilSum / usedTables);
    }
    if (w[4] > 0) {
      weightSum += w[4];
      weightedSum += w[4] * (m.R > 0 ? stable / m.R : 0);
    }
    return weightSum === 0 ? 100 : 100 * (weightedSum / weightSum);
  }

  /**
   * Current normalized total for `objective` (default: the full objective).
   * @param {import('./model.js').Objective} [objective]
   * @returns {number}
   */
  total(objective = this.model.objective) {
    return this.combine(
      objective,
      this.famWeighted,
      this.friendMatched,
      this.zoneMatched,
      this.utilSum,
      this.usedTables,
      this.stable,
    );
  }

  /**
   * Current component values keyed by SP ID (`null` when not applicable), matching the
   * validator's `scorePlan().components` for complete plans (SP-05 as the table-level proxy).
   * @returns {Record<string, number|null>}
   */
  components() {
    const m = this.model;
    const app = m.objective.applicable;
    return {
      [SOFT_PREFERENCE_ID.SP_01]: app[0] ? (m.K > 0 ? this.famWeighted / m.K : 0) : null,
      [SOFT_PREFERENCE_ID.SP_02]: app[1] ? this.friendMatched / m.W2 : null,
      [SOFT_PREFERENCE_ID.SP_03]: app[2] ? this.zoneMatched / m.P : null,
      [SOFT_PREFERENCE_ID.SP_04]: this.usedTables > 0 ? this.utilSum / this.usedTables : null,
      [SOFT_PREFERENCE_ID.SP_05]: app[4] ? this.stable / m.R : null,
    };
  }

  /**
   * Record a net count change for table `t` in the scratch buffers.
   * @param {number} t
   * @param {number} delta
   * @param {number} wcDelta
   */
  _touchTable(t, delta, wcDelta) {
    if (this.tDelta[t] === 0 && this.tWcDelta[t] === 0) {
      let seen = false;
      for (let i = 0; i < this.touchedTCount; i++) {
        if (this.touchedT[i] === t) {
          seen = true;
          break;
        }
      }
      if (!seen) {
        this.touchedT[this.touchedTCount] = t;
        this.touchedTCount += 1;
      }
    }
    this.tDelta[t] += delta;
    this.tWcDelta[t] += wcDelta;
  }

  /** Reset table scratch buffers. */
  _clearTouchedTables() {
    for (let i = 0; i < this.touchedTCount; i++) {
      const t = this.touchedT[i];
      this.tDelta[t] = 0;
      this.tWcDelta[t] = 0;
    }
    this.touchedTCount = 0;
  }

  /**
   * Evaluate the normalized total after `move` without mutating membership (pure w.r.t. the
   * assignment; only scratch buffers and the proposal record are written).
   * Must be called on a move whose movers are distinct.
   *
   * @param {Move} move
   * @param {import('./model.js').Objective} [objective]
   * @returns {number} Total score after the move.
   */
  evaluate(move, objective = this.model.objective) {
    const m = this.model;
    const T = m.T;
    const n = move.n;
    const gs = move.guests;
    const tos = move.to;
    const newTable = this.newTable;

    for (let i = 0; i < n; i++) newTable[gs[i]] = tos[i];

    // Aggregate table and (family, table) count changes.
    this.ftCount = 0;
    for (let i = 0; i < n; i++) {
      const g = gs[i];
      const to = tos[i];
      const from = this.tableOf[g];
      if (from === to) continue;
      const wc = m.isWc[g];
      const f = m.family[g];
      if (from >= 0) {
        this._touchTable(from, -1, -wc);
        if (f >= 0) this._addFamilyDelta(f * T + from, -1);
      }
      if (to >= 0) {
        this._touchTable(to, 1, wc);
        if (f >= 0) this._addFamilyDelta(f * T + to, 1);
      }
    }

    // SP-01 family cohesion.
    let famWeighted = this.famWeighted;
    this.propFamCount = 0;
    for (let i = 0; i < this.ftCount; i++) {
      const key = this.ftKey[i];
      const d = this.ftDelta[i];
      if (d === 0) continue;
      const f = (key / T) | 0;
      const before = this.famCount[key];
      const change = pairCount(before + d) - pairCount(before);
      let slot = -1;
      for (let j = 0; j < this.propFamCount; j++) {
        if (this.propFamIdx[j] === f) {
          slot = j;
          break;
        }
      }
      if (slot < 0) {
        slot = this.propFamCount;
        this.propFamIdx[slot] = f;
        this.propFamPairs[slot] = this.famPairs[f];
        this.propFamCount += 1;
      }
      this.propFamPairs[slot] += change;
    }
    for (let j = 0; j < this.propFamCount; j++) {
      const f = this.propFamIdx[j];
      const coh = familyCohesion(this.propFamPairs[j], m.famIdeal[f]);
      this.propFamCoh[j] = coh;
      famWeighted += m.famK[f] * (coh - this.famCoh[f]);
    }

    // SP-02 friends, SP-03 preferred zone, SP-05 stability (per mover).
    let friendMatched = this.friendMatched;
    let zoneMatched = this.zoneMatched;
    let stable = this.stable;
    for (let i = 0; i < n; i++) {
      const g = gs[i];
      const to = tos[i];
      const from = this.tableOf[g];
      if (from === to) continue;
      const fi = m.friendIdx[g];
      if (fi.length > 0) {
        const fw = m.friendW[g];
        for (let k = 0; k < fi.length; k++) {
          const h = fi[k];
          const hNew = newTable[h];
          const hFrom = this.tableOf[h];
          // When both endpoints really move, count the pair once (from the smaller index).
          if (hNew !== NO_CHANGE && hNew !== hFrom && h < g) continue;
          const hTo = hNew !== NO_CHANGE ? hNew : hFrom;
          const before = from >= 0 && from === hFrom ? 1 : 0;
          const after = to >= 0 && to === hTo ? 1 : 0;
          if (before !== after) friendMatched += fw[k] * (after - before);
        }
      }
      const pz = m.prefZone[g];
      if (pz >= 0) {
        const before = from >= 0 && m.zone[from] === pz ? 1 : 0;
        const after = to >= 0 && m.zone[to] === pz ? 1 : 0;
        zoneMatched += after - before;
      }
      if (m.inR[g]) {
        const base = m.baseTable[g];
        if (base >= 0) {
          stable += (to === base ? 1 : 0) - (from === base ? 1 : 0);
        }
      }
    }

    // SP-04 utilization.
    let utilSum = this.utilSum;
    let usedTables = this.usedTables;
    for (let i = 0; i < this.touchedTCount; i++) {
      const t = this.touchedT[i];
      const d = this.tDelta[t];
      if (d === 0) continue;
      const before = this.count[t];
      const after = before + d;
      utilSum += utilizationTerm(after, m.cap[t]) - utilizationTerm(before, m.cap[t]);
      usedTables += (after > 0 ? 1 : 0) - (before > 0 ? 1 : 0);
    }

    for (let i = 0; i < n; i++) newTable[gs[i]] = NO_CHANGE;
    this._clearTouchedTables();

    this.propFamWeighted = famWeighted;
    this.propFriendMatched = friendMatched;
    this.propZoneMatched = zoneMatched;
    this.propUtilSum = utilSum;
    this.propUsedTables = usedTables;
    this.propStable = stable;
    this.propTotal = this.combine(objective, famWeighted, friendMatched, zoneMatched, utilSum, usedTables, stable);
    this.propValid = true;
    return this.propTotal;
  }

  /**
   * @param {number} key
   * @param {number} delta
   */
  _addFamilyDelta(key, delta) {
    for (let i = 0; i < this.ftCount; i++) {
      if (this.ftKey[i] === key) {
        this.ftDelta[i] += delta;
        return;
      }
    }
    this.ftKey[this.ftCount] = key;
    this.ftDelta[this.ftCount] = delta;
    this.ftCount += 1;
  }

  /**
   * Apply `move` using the proposal computed by the immediately preceding `evaluate(move)`.
   * Callers are responsible for legality (see `legality.js`); this method never validates.
   * @param {Move} move
   */
  commit(move) {
    if (!this.propValid) {
      throw new InternalInvariantError('SolverState.commit called without a matching evaluate.');
    }
    const n = move.n;
    for (let i = 0; i < n; i++) {
      const g = move.guests[i];
      const to = move.to[i];
      const from = this.tableOf[g];
      if (from === to) continue;
      if (from >= 0) this._remove(g);
      if (to >= 0) this._add(g, to);
    }
    for (let j = 0; j < this.propFamCount; j++) {
      const f = this.propFamIdx[j];
      this.famPairs[f] = this.propFamPairs[j];
      this.famCoh[f] = this.propFamCoh[j];
    }
    this.famWeighted = this.propFamWeighted;
    this.friendMatched = this.propFriendMatched;
    this.zoneMatched = this.propZoneMatched;
    this.utilSum = this.propUtilSum;
    this.usedTables = this.propUsedTables;
    this.stable = this.propStable;
    this.propValid = false;
  }

  /**
   * Evaluate and commit `move` (no legality check). Returns the new full-objective total.
   * @param {Move} move
   * @returns {number}
   */
  apply(move) {
    this.evaluate(move);
    this.commit(move);
    return this.total();
  }

  /**
   * Check every bookkeeping invariant. Returns a list of problems (empty when consistent).
   * Used by tests and as a debugging aid; the solver's final safeguard is `validatePlan`.
   * @param {{ requireComplete?: boolean }} [opts]
   * @returns {Array<string>}
   */
  verify({ requireComplete = false } = {}) {
    const m = this.model;
    const { G, T, F } = m;
    const problems = [];
    const count = new Int32Array(T);
    const wc = new Int32Array(T);
    const fam = new Int32Array(F * T);
    let placed = 0;
    for (let t = 0; t < T; t++) {
      const list = this.members[t];
      const ids = this.memberIds[t];
      if (list.length !== ids.length) problems.push(`table ${t}: members/memberIds length mismatch`);
      for (let p = 0; p < list.length; p++) {
        const g = list[p];
        if (this.tableOf[g] !== t) problems.push(`guest ${g} listed at table ${t} but tableOf=${this.tableOf[g]}`);
        if (this.memberPos[g] !== p) problems.push(`guest ${g} memberPos mismatch`);
        if (ids[p] !== m.guestIds[g]) problems.push(`guest ${g} memberIds mismatch`);
      }
    }
    for (let g = 0; g < G; g++) {
      const t = this.tableOf[g];
      if (t < 0) {
        if (requireComplete) problems.push(`guest ${g} is unplaced`);
        continue;
      }
      placed += 1;
      count[t] += 1;
      if (m.isWc[g]) wc[t] += 1;
      if (m.family[g] >= 0) fam[m.family[g] * T + t] += 1;
      if (m.isWarm[g] && !m.warmTable[t]) problems.push(`guest ${g} requires warm seating at non-warm table ${t}`);
      if (m.locked[g] && m.lockedTable[g] !== t) problems.push(`locked guest ${g} moved off table ${m.lockedTable[g]}`);
      for (const h of m.conflicts[g]) {
        if (h > g && this.tableOf[h] === t) problems.push(`conflict ${g}-${h} at table ${t}`);
      }
    }
    if (placed !== this.placed) problems.push(`placed counter ${this.placed} != ${placed}`);
    for (let t = 0; t < T; t++) {
      if (count[t] !== this.count[t]) problems.push(`table ${t} count ${this.count[t]} != ${count[t]}`);
      if (wc[t] !== this.wcCount[t]) problems.push(`table ${t} wcCount ${this.wcCount[t]} != ${wc[t]}`);
      if (count[t] > m.cap[t]) problems.push(`table ${t} over capacity`);
      if (wc[t] > m.availWc[t]) problems.push(`table ${t} wheelchair users exceed available wheelchair seats`);
    }
    for (let i = 0; i < F * T; i++) {
      if (fam[i] !== this.famCount[i]) {
        problems.push(`family-table count mismatch at ${i}`);
        break;
      }
    }
    for (let g = 0; g < G; g++) {
      if (this.newTable[g] !== NO_CHANGE) {
        problems.push('scratch newTable not reset');
        break;
      }
    }
    return problems;
  }
}
