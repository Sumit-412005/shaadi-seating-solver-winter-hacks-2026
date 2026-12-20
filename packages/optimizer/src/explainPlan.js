import { canonicalizeAssignments, canonicalizeSnapshot } from '@shaadi/domain';
import { buildValidationContext, validatePlan } from '@shaadi/validator';
import { buildExplanations } from './explainer.js';
import { buildSolverModel } from './model.js';
import { UNPLACED } from './state.js';

/**
 * Explain a plan as it stands now (`FR-13`), with the same logic as the optimizer's own output. This is
 * for plans that were edited after optimization: a manual move or swap can make the stored reasons of the
 * moved guests, and of their family and friends, untrue.
 *
 * Seats, locks and scores are never changed. An assignment that takes part in a hard-constraint violation
 * gets no explanation (`[]`, `null`): every text of the explainer, including the generic one, states that
 * the seat meets the seating rules.
 *
 * @param {{
 *   snapshot: object,
 *   assignments: Array<import('@shaadi/domain').SeatAssignment>,
 *   baselineAssignments?: Array<import('@shaadi/domain').SeatAssignment>
 * }} params  `baselineAssignments` are those of the plan this one was derived from; they decide
 *   `PRESERVED_FROM_PREVIOUS_PLAN`.
 * @returns {Array<import('@shaadi/domain').SeatAssignment>} Copies in canonical guest order, with
 *   `explanations` and `explanationSummary` rebuilt.
 */
export function explainAssignments({ snapshot, assignments, baselineAssignments }) {
  const canonical = canonicalizeSnapshot(snapshot);
  const plan = canonicalizeAssignments(assignments);
  const { violations } = validatePlan({ snapshot: canonical, assignments: plan });
  const inViolation = new Set(violations.flatMap((v) => v.guestIds));

  const ctx = buildValidationContext({ snapshot: canonical, assignments: [], baselineAssignments });
  const model = buildSolverModel({ ctx, weights: {}, validLocks: plan.filter((a) => a.isLocked) });
  const tableOf = new Int32Array(model.G).fill(UNPLACED);
  const seatOf = new Int32Array(model.G);
  for (const { guestId, tableId, seatNumber } of plan) {
    const g = model.guestIndexById.get(guestId);
    const t = model.tableIndexById.get(tableId);
    if (g === undefined || t === undefined || tableOf[g] !== UNPLACED) continue;
    tableOf[g] = t;
    seatOf[g] = seatNumber;
  }

  const { explanations, summaries } = buildExplanations(model, tableOf, seatOf, {
    familyNameById: new Map(canonical.families.map((f) => [f.id, f.name])),
    hasBaseline: Array.isArray(baselineAssignments),
  });
  return plan.map((assignment) => {
    const g = model.guestIndexById.get(assignment.guestId);
    const explained = g !== undefined && !inViolation.has(assignment.guestId);
    return {
      ...assignment,
      explanations: explained ? explanations[g] : [],
      explanationSummary: explained ? summaries[g] : null,
    };
  });
}
