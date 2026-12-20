import { ADJUSTMENT_TYPE, ConflictError, ENUM_VALUE_SETS, InputValidationError, PLAN_STATUS } from '@shaadi/domain';
import { computePlanDiff, explainAssignments } from '@shaadi/optimizer';
import { validateAdjustment, violationKey } from '@shaadi/validator';
import { hardConstraintViolation } from '../errors.js';
import { assertNoIssues, pick, unknownFieldIssues, versionIssues } from '../validation/fields.js';
import { PLAN_KIND, assertCurrentVersion, requireEntity } from './entities.js';
import { storedScore, validationSummaryOf } from './planReview.js';

const ADJUSTABLE_PLAN_STATUSES = Object.freeze([PLAN_STATUS.DRAFT, PLAN_STATUS.ACTIVE]);

const FIELDS = Object.freeze({
  [ADJUSTMENT_TYPE.MOVE]: ['guestId', 'toTableId', 'toSeatNumber'],
  [ADJUSTMENT_TYPE.SWAP]: ['guestIdA', 'guestIdB'],
  [ADJUSTMENT_TYPE.TOGGLE_LOCK]: ['guestId', 'isLocked'],
});

const LABEL = Object.freeze({
  [ADJUSTMENT_TYPE.MOVE]: 'Manual move',
  [ADJUSTMENT_TYPE.SWAP]: 'Manual swap',
  [ADJUSTMENT_TYPE.TOGGLE_LOCK]: 'Lock change',
});

/** Problems that `validateAdjustment` reports and that unlocking a seat solves. */
const LOCK_CODES = new Set(['GUEST_LOCKED', 'SEAT_LOCKED']);

/** @returns {{ planVersion: number, adjustment: object }} */
function parseAdjustment(input) {
  const { type, planVersion } = input;
  assertNoIssues('The adjustment is not valid.', [
    ...(ENUM_VALUE_SETS.ADJUSTMENT_TYPE.has(type)
      ? unknownFieldIssues(input, ['type', 'planVersion', ...FIELDS[type]])
      : [{ code: 'INVALID_ENUM', field: 'type', message: '"type" must be MOVE, SWAP or TOGGLE_LOCK.' }]),
    ...versionIssues(planVersion, 'planVersion'),
  ]);
  return { planVersion, adjustment: pick(input, ['type', ...FIELDS[type]]) };
}

/**
 * A move or swap must lead to a plan without any violation. Setting a lock moves nobody, so that is also
 * possible in a plan that the latest RSVP changes made invalid: planners lock seats before re-optimizing.
 */
function assertAllowed({ type }, { errors, violations, introducedViolations }) {
  if (errors.some(({ code }) => LOCK_CODES.has(code))) throw new ConflictError('The seat is locked. Unlock it first.', { code: 'SEAT_LOCKED', details: errors });
  if (errors.length > 0) throw new InputValidationError('This adjustment is not possible.', errors);
  const blocking = type === ADJUSTMENT_TYPE.TOGGLE_LOCK ? introducedViolations : violations;
  if (blocking.length === 0) return;
  const introduced = new Set(introducedViolations.map(violationKey));
  throw hardConstraintViolation(
    (count) => (introduced.size > 0 ? `${LABEL[type]} violates ${count}.` : `The plan already violates ${count} with the current event data, and this change does not solve that. Re-optimize it first.`),
    blocking.map((violation) => ({ ...violation, introduced: introduced.has(violationKey(violation)) })),
  );
}

const isSameSeat = (a, b) => ['tableId', 'seatNumber', 'slotType', 'isLocked'].every((field) => a[field] === b[field]);

const codesOf = (assignment) => assignment.explanations.map(({ code }) => code).join();

/** The summary contains the text of every reason, so equal summaries with equal codes are equal explanations. */
const isSameExplanation = (a, b) => a.explanationSummary === b.explanationSummary && codesOf(a) === codesOf(b);

/**
 * Manual changes of a plan: move a guest, swap two guests, lock or unlock a seat (`FR-11`, `AC-13`).
 * @param {import('./index.js').ServiceContext} context
 */
export function createAdjustmentService({ repositories, access, planReview, history, now }) {
  const { plans } = repositories;

  return {
    /**
     * Apply one adjustment, or change nothing. The reasons of everybody at the affected tables are derived
     * again, because the change may have separated or united relatives and friends (`FR-13`).
     * @param {object} input  `{ type, planVersion, ... }` with the fields of `FIELDS[type]`.
     */
    async adjust(caller, eventId, planId, input) {
      await access.requireEvent(caller, eventId);
      const { planVersion, adjustment } = parseAdjustment(input);
      const plan = await requireEntity(PLAN_KIND, plans, eventId, planId);
      if (!ADJUSTABLE_PLAN_STATUSES.includes(plan.status)) {
        throw new ConflictError(`Only a DRAFT or ACTIVE plan can be adjusted. This plan is ${plan.status}.`, {
          code: 'PLAN_NOT_ADJUSTABLE',
          details: { entityType: PLAN_KIND.type, entityId: planId, status: plan.status },
        });
      }
      assertCurrentVersion(PLAN_KIND, plan, planVersion);

      const { snapshot, assignments, baselineAssignments, inputErrors } = await planReview.loadPlanData(plan);
      if (inputErrors.length > 0) throw new InputValidationError('The event data is not valid, so no plan can be adjusted.', inputErrors);
      const result = validateAdjustment({ snapshot, assignments, adjustment, mode: plan.sourceMode, weights: plan.scoreBreakdown.weights, baselineAssignments });
      assertAllowed(adjustment, result);

      const storedOf = new Map(assignments.map((assignment) => [assignment.guestId, assignment]));
      const adjusted = result.assignments.filter((after) => !isSameSeat(after, storedOf.get(after.guestId)));
      const reply = ({ version, scoreBreakdown, diffSummary, validationSummary }, affectedTableIds, updatedAssignments) => ({
        planId,
        planVersion: version,
        scoreBreakdown,
        diffSummary,
        validationSummary,
        affectedTableIds,
        updatedAssignments,
      });
      if (adjusted.length === 0) return reply(plan, [], []);

      const affectedTables = new Set(result.affectedTableIds);
      const explainedOf = new Map(explainAssignments({ snapshot, assignments: result.assignments, baselineAssignments }).map((assignment) => [assignment.guestId, assignment]));
      const next = result.assignments.map((assignment) => (affectedTables.has(assignment.tableId) ? explainedOf.get(assignment.guestId) : assignment));
      const changed = next.filter((after) => {
        const before = storedOf.get(after.guestId);
        return !isSameSeat(after, before) || !isSameExplanation(after, before);
      });

      const saved = await plans.saveAdjustment(plan, {
        changes: {
          scoreBreakdown: storedScore(result.scoreBreakdown),
          validationSummary: validationSummaryOf({ snapshot, assignments: next, violations: result.violations }),
          diffSummary:
            baselineAssignments === undefined
              ? plan.diffSummary
              : computePlanDiff({ baselineAssignments, assignments: next, unlockedDueToInvalidity: plan.diffSummary?.unlockedDueToInvalidity ?? [] }).summary,
        },
        assignments: changed,
        validatedDataVersion: snapshot.event.dataVersion,
        history: history.planAdjusted(caller, plan, adjustment.type, adjusted.map((after) => ({ before: storedOf.get(after.guestId), after }))),
        now: now(),
      });
      return reply(saved, result.affectedTableIds, changed.map((assignment) => ({ ...assignment, updatedAt: saved.updatedAt })));
    },
  };
}
