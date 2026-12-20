/**
 * Test harness for optimizer internals: builds the same validator context, solver model and
 * pinned-lock state as `solve.js`, and materializes table-level states into SeatAssignments so the
 * validator (`validatePlan` / `scorePlan`) can serve as the independent oracle.
 */
import {
  ID_PREFIX,
  OPTIMIZATION_MODE,
  canonicalizeAssignments,
  canonicalizeSnapshot,
  createSeatAssignment,
  deriveSlotType,
} from '@shaadi/domain';
import { auditLockedAssignments, buildValidationContext, resolveWeights, scorePlan, validatePlan } from '@shaadi/validator';
import { constructAssignment } from '../../src/constructive.js';
import { LEGALITY, fastLegality, registryViolation } from '../../src/legality.js';
import { buildSolverModel } from '../../src/model.js';
import { moveKindThresholds, proposeMove } from '../../src/moves.js';
import { assignSeats } from '../../src/seatAssigner.js';
import { Move, SolverState, UNPLACED, moveCapacity } from '../../src/state.js';
import { FIXED_TIME, fixedId } from './builders.js';

export const DEFAULT_MIX = Object.freeze({ relocate: 0.45, swap: 0.4, familyBlock: 0.15 });

/**
 * @param {object} snapshot
 * @param {{ mode?: string, weights?: Record<string, number>, baselineAssignments?: Array<object>, preserveLocked?: boolean }} [options]
 */
export function buildHarness(snapshot, { mode = OPTIMIZATION_MODE.FULL, weights, baselineAssignments, preserveLocked = true } = {}) {
  const canonical = canonicalizeSnapshot(snapshot);
  const baseline = baselineAssignments ? canonicalizeAssignments(baselineAssignments) : undefined;
  const audit =
    baseline && preserveLocked
      ? auditLockedAssignments({ snapshot: canonical, baselineAssignments: baseline })
      : { validLocks: [], unlocked: [] };
  const ctx = buildValidationContext({ snapshot: canonical, assignments: [], baselineAssignments: baseline });
  const resolvedWeights = resolveWeights(mode, weights);
  const model = buildSolverModel({ ctx, weights: resolvedWeights, validLocks: audit.validLocks });
  const state = new SolverState(model);
  const move = new Move(moveCapacity(model));
  for (const g of model.lockedGuests) {
    move.reset().add(g, model.lockedTable[g]);
    if (registryViolation(state, move)) throw new Error(`lock of guest ${g} could not be pinned`);
    state.apply(move);
  }
  return {
    snapshot: canonical,
    baseline,
    audit,
    model,
    state,
    move,
    mode,
    weights: resolvedWeights,
    scratchA: new Int32Array(Math.max(1, model.maxCap)),
    scratchB: new Int32Array(Math.max(1, model.maxCap)),
    thresholds: moveKindThresholds(DEFAULT_MIX),
  };
}

/**
 * Seat every unplaced unlocked guest with the real Phase 1 (throws if construction fails).
 * @param {ReturnType<typeof buildHarness>} h
 */
export function constructComplete(h, { maxRepairSteps = 2000 } = {}) {
  const queue = [];
  for (let g = 0; g < h.model.G; g++) if (h.state.tableOf[g] === UNPLACED) queue.push(g);
  const result = constructAssignment(h.state, { queue, maxRepairSteps });
  if (!result.success) throw new Error('construction failed in test harness');
  return result;
}

/**
 * Apply `steps` random legal moves (fast pre-screen + registry), returning per-kind counts.
 * @param {ReturnType<typeof buildHarness>} h
 * @param {import('../../src/prng.js').Mulberry32} rng
 * @param {number} steps
 */
export function randomWalk(h, rng, steps) {
  let applied = 0;
  for (let i = 0; i < steps; i++) {
    if (proposeMove(h.state, rng, h.move, h.thresholds, h.scratchA, h.scratchB) < 0) continue;
    if (fastLegality(h.state, h.move) !== LEGALITY.LEGAL) continue;
    if (registryViolation(h.state, h.move)) continue;
    h.state.apply(h.move);
    applied += 1;
  }
  return applied;
}

/**
 * Materialize a complete table-level state into SeatAssignments using the real Phase 3.
 * @param {ReturnType<typeof buildHarness>} h
 * @param {Int32Array|Array<number>} tableOf
 * @param {{ preserveBaselineSeats?: boolean }} [options]
 */
export function materialize(h, tableOf, { preserveBaselineSeats = false } = {}) {
  const { model } = h;
  const seatOf = assignSeats(model, tableOf, { preserveBaselineSeats });
  const assignments = [];
  for (let g = 0; g < model.G; g++) {
    const table = model.tables[tableOf[g]];
    assignments.push(
      createSeatAssignment({
        planId: fixedId(ID_PREFIX.PLAN, 99),
        eventId: h.snapshot.event.id,
        guestId: model.guestIds[g],
        tableId: table.id,
        seatNumber: seatOf[g],
        slotType: deriveSlotType(seatOf[g], table.wheelchairSlots),
        isLocked: model.locked[g] === 1,
        updatedAt: FIXED_TIME,
      }),
    );
  }
  return assignments;
}

/**
 * Table-level materialization for the SP-05 oracle: a guest at its baseline table keeps its baseline
 * seat, everyone else gets seat 1. Seats may collide (the scorer does not validate), which is fine:
 * only scoring is evaluated, under the documented SP-05 proxy assumption (baseline seats kept).
 */
export function materializeTableLevel(h, tableOf) {
  const { model } = h;
  return Array.from({ length: model.G }, (_, g) => {
    const t = tableOf[g];
    const seat = model.inR[g] && model.baseTable[g] === t && model.baseSeat[g] >= 1 ? model.baseSeat[g] : 1;
    return createSeatAssignment({
      planId: fixedId(ID_PREFIX.PLAN, 98),
      eventId: h.snapshot.event.id,
      guestId: model.guestIds[g],
      tableId: model.tableIds[t],
      seatNumber: seat,
      slotType: deriveSlotType(seat, model.tables[t].wheelchairSlots),
      isLocked: false,
      updatedAt: FIXED_TIME,
    });
  });
}

/** Authoritative score of a table-level state (validator `scorePlan`). */
export function oracleScore(h, assignments) {
  return scorePlan({
    snapshot: h.snapshot,
    assignments,
    mode: h.mode,
    weights: h.weights,
    baselineAssignments: h.baseline,
  });
}

/** Authoritative validation of a materialized plan. */
export function oracleValidate(h, assignments) {
  return validatePlan({
    snapshot: h.snapshot,
    assignments,
    mode: h.mode,
    weights: h.weights,
    baselineAssignments: h.baseline,
  });
}

/**
 * Deep copy of every mutable field of a SolverState (excluding transient proposal fields).
 * @param {import('../../src/state.js').SolverState} state
 */
export function stateFingerprint(state) {
  return {
    tableOf: Array.from(state.tableOf),
    members: state.members.map((l) => [...l]),
    memberIds: state.memberIds.map((l) => [...l]),
    memberPos: Array.from(state.memberPos),
    count: Array.from(state.count),
    wcCount: Array.from(state.wcCount),
    famCount: Array.from(state.famCount),
    famPairs: Array.from(state.famPairs),
    famCoh: Array.from(state.famCoh),
    placed: state.placed,
    famWeighted: state.famWeighted,
    friendMatched: state.friendMatched,
    zoneMatched: state.zoneMatched,
    utilSum: state.utilSum,
    usedTables: state.usedTables,
    stable: state.stable,
    newTable: Array.from(state.newTable),
    tDelta: Array.from(state.tDelta),
    tWcDelta: Array.from(state.tWcDelta),
    touchedTCount: state.touchedTCount,
  };
}

/** Guest index of spec guest `i` (IDs sort in spec order, so this is the rank among confirmed guests). */
export function guestIndex(h, guestId) {
  const g = h.model.guestIndexById.get(guestId);
  if (g === undefined) throw new Error(`unknown or unconfirmed guest ${guestId}`);
  return g;
}

/** Table index of a table ID. */
export function tableIndex(h, tableId) {
  const t = h.model.tableIndexById.get(tableId);
  if (t === undefined) throw new Error(`unknown table ${tableId}`);
  return t;
}
