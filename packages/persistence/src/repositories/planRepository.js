import { ConflictError, ENTITY_TYPE, PLAN_STATUS } from '@shaadi/domain';
import { PartialWriteError, writeInBatches } from '../batchWriter.js';
import { SK_PREFIX, assignmentKey, eventKey, fromItem, planKey, planPk, toItem } from '../keys.js';
import { queryAll } from '../queries.js';
import { allOf, equals, isOneOf, itemExists, itemNotExists } from '../table/actions.js';
import {
  EventChangedError,
  activationActions,
  appendHistory,
  commit,
  explainEventCondition,
  readActiveEvent,
  retryOnEventChange,
} from '../transactions.js';
import { createEntityStore } from './entityStore.js';

const assignmentItem = (assignment) => toItem('SEAT_ASSIGNMENT', assignmentKey(assignment.planId, assignment.guestId), assignment);

/**
 * Seating plans and their assignments (`ARCHITECTURE.md` §5.5).
 *
 * The ~400 assignments of a plan do not fit into one transaction, so writing a plan is **not atomic**.
 * Safety comes from the status instead: a plan stays `STAGING` until it has been read back and verified,
 * and no operation of this repository turns a `STAGING` or `ABANDONED` plan into an active one.
 *
 * @param {import('../table/actions.js').TableGateway} table
 * @param {object} [batchOptions]  See `writeInBatches`.
 */
export function createPlanRepository(table, batchOptions) {
  const plans = createEntityStore(table, { type: ENTITY_TYPE.PLAN, label: 'Seating plan', skPrefix: SK_PREFIX.PLAN, keyOf: planKey });
  const assignmentRange = (planId) => ({ pk: planPk(planId), skPrefix: SK_PREFIX.ASSIGNMENT });

  async function writeAll(what, requests) {
    const result = await writeInBatches(table, requests, batchOptions);
    if (result.failedKeys.length > 0) throw new PartialWriteError(what, result);
  }

  return {
    get: plans.get,
    listNewestFirst: plans.listNewestFirst,

    /** All stored assignments of a plan in any status, ordered by guest ID. */
    getAssignments: async (planId) => (await queryAll(table, assignmentRange(planId))).map(fromItem),

    /**
     * Step 1 of staging: store the plan as `STAGING` and give it the next plan number of the event. A
     * repeated call for the same plan keeps the number it already has.
     * @param {import('@shaadi/domain').SeatingPlan} plan
     * @returns {Promise<import('@shaadi/domain').SeatingPlan>} The stored header. If a later step has
     *   already been done for this plan, the stored plan is returned unchanged.
     */
    stageHeader: (plan) =>
      retryOnEventChange(async () => {
        const existing = await plans.get(plan.eventId, plan.id);
        if (existing && existing.status !== PLAN_STATUS.STAGING) return existing;
        if (existing) {
          const header = { ...plan, status: PLAN_STATUS.STAGING, planNumber: existing.planNumber, createdAt: existing.createdAt };
          await commit(table, [
            {
              kind: 'put',
              item: toItem(ENTITY_TYPE.PLAN, planKey(plan.eventId, plan.id), header),
              condition: equals('status', PLAN_STATUS.STAGING),
              onConditionFailed: plans.explainChange(plan.eventId, plan.id),
            },
          ]);
          return header;
        }
        const event = await readActiveEvent(table, plan.eventId);
        const header = { ...plan, status: PLAN_STATUS.STAGING, planNumber: event.planCounter + 1 };
        await commit(table, [
          {
            kind: 'update',
            key: eventKey(plan.eventId),
            add: { planCounter: 1 },
            condition: allOf(equals('status', event.status), equals('planCounter', event.planCounter)),
            onConditionFailed: () => explainEventCondition(table, plan.eventId, () => new EventChangedError()),
          },
          {
            kind: 'put',
            item: toItem(ENTITY_TYPE.PLAN, planKey(plan.eventId, plan.id), header),
            condition: itemNotExists(),
            onConditionFailed: () => new EventChangedError(),
          },
        ]);
        return header;
      }),

    /**
     * Step 2 of staging: write the assignments. Not atomic, but repeatable, because the keys are
     * deterministic. Assignments that an earlier attempt left behind and that are not part of this result
     * are deleted.
     * @param {string} planId
     * @param {Array<import('@shaadi/domain').SeatAssignment>} assignments
     * @throws {PartialWriteError} when some items could not be written
     */
    async stageAssignments(planId, assignments) {
      const items = assignments.map(assignmentItem);
      const wanted = new Set(items.map((item) => item.SK));
      const leftovers = (await queryAll(table, { ...assignmentRange(planId), keysOnly: true })).filter((key) => !wanted.has(key.SK));
      await writeAll('Plan assignments', [...leftovers.map((key) => ({ delete: key })), ...items.map((item) => ({ put: item }))]);
    },

    /**
     * Step 3 of staging, after the stored plan has been verified: `STAGING → DRAFT`.
     * @param {import('@shaadi/domain').SeatingPlan} plan  The header that was verified; a header that was staged again since then is rejected.
     * @param {{ validationSummary: object, now: string }} options
     */
    async promoteToDraft(plan, { validationSummary, now }) {
      const item = await commit(table, [
        {
          kind: 'update',
          key: planKey(plan.eventId, plan.id),
          set: { status: PLAN_STATUS.DRAFT, validationSummary, updatedAt: now },
          condition: allOf(
            equals('status', PLAN_STATUS.STAGING),
            equals('inputDataVersion', plan.inputDataVersion),
            equals('expectedAssignmentCount', plan.expectedAssignmentCount),
          ),
          onConditionFailed: plans.explainChange(plan.eventId, plan.id),
        },
      ]);
      return fromItem(item);
    },

    /**
     * `STAGING → ABANDONED`. Plans in any other status are left alone, so a repeated or late call cannot
     * take a verified plan away.
     * @returns {Promise<import('@shaadi/domain').SeatingPlan|null>} The plan as it is now.
     */
    async abandon(eventId, planId, { now }) {
      const plan = await plans.get(eventId, planId);
      if (plan?.status !== PLAN_STATUS.STAGING) return plan;
      const item = await commit(table, [
        {
          kind: 'update',
          key: planKey(eventId, planId),
          set: { status: PLAN_STATUS.ABANDONED, updatedAt: now },
          condition: equals('status', PLAN_STATUS.STAGING),
          onConditionFailed: plans.explainChange(eventId, planId),
        },
      ]);
      return fromItem(item);
    },

    /**
     * Make a verified plan the active one, in one transaction with the archiving of the previous plan
     * (§5.4). If any condition fails, nothing changes and the previous plan stays active.
     *
     * The plan is read before the transaction, not after it: a read that fails afterwards would report a
     * successful activation as an error. The condition on `version` makes sure that this is the plan that
     * was activated.
     * @param {Parameters<typeof activationActions>[1] & { history: import('@shaadi/domain').HistoryEntry }} activation
     * @returns {Promise<import('@shaadi/domain').SeatingPlan>}
     */
    async activate({ history, ...activation }) {
      const plan = await plans.get(activation.eventId, activation.planId);
      await commit(table, [...activationActions(table, activation), appendHistory(history)]);
      return { ...plan, status: PLAN_STATUS.ACTIVE, validationSummary: activation.validationSummary, updatedAt: activation.now };
    },

    /**
     * Save a manual adjustment (§5.4): the new plan figures and the changed assignments, all or nothing.
     * Seats have no items of their own; that two edits cannot take the same seat is guaranteed by the
     * condition on `plan.version`, which serializes the edits of a plan (§5.3).
     *
     * @param {import('@shaadi/domain').SeatingPlan} plan  As read; its `version` is the expected one.
     * @param {{
     *   changes: Partial<import('@shaadi/domain').SeatingPlan>,
     *   assignments: Array<import('@shaadi/domain').SeatAssignment>,
     *   validatedDataVersion: number, history: import('@shaadi/domain').HistoryEntry, now: string
     * }} adjustment
     * @returns {Promise<import('@shaadi/domain').SeatingPlan>}
     */
    async saveAdjustment(plan, { changes, assignments, validatedDataVersion, history, now }) {
      const planChanged = plans.explainChange(plan.eventId, plan.id);
      await commit(table, [
        {
          kind: 'check',
          key: eventKey(plan.eventId),
          condition: allOf(equals('status', 'ACTIVE'), equals('dataVersion', validatedDataVersion)),
          onConditionFailed: () =>
            explainEventCondition(table, plan.eventId, () => new ConflictError('The event data changed while the adjustment was being checked. Reload and try again.')),
        },
        {
          ...plans.updateAction(plan, changes, now),
          condition: allOf(equals('version', plan.version), isOneOf('status', [PLAN_STATUS.DRAFT, PLAN_STATUS.ACTIVE])),
        },
        ...assignments.map((assignment) => ({
          kind: 'put',
          item: assignmentItem({ ...assignment, updatedAt: now }),
          condition: itemExists(),
          onConditionFailed: planChanged,
        })),
        appendHistory(history),
      ]);
      return plans.updated(plan, changes, now);
    },

    /** Delete the assignments of a plan whose header no longer exists (§5.8). */
    async deleteAssignments(planId) {
      const keys = await queryAll(table, { ...assignmentRange(planId), keysOnly: true });
      await writeAll('Deletion of plan assignments', keys.map((key) => ({ delete: key })));
    },
  };
}
