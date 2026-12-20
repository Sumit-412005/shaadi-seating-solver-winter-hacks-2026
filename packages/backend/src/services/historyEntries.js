import { ADJUSTMENT_TYPE, HISTORY_ACTION, ID_PREFIX, OPTIMIZATION_MODE, RSVP_STATUS, createHistoryEntry } from '@shaadi/domain';
import { MAX_HISTORY_DETAILS_BYTES } from '../config.js';
import { capReport } from '../utils/capReport.js';

/** `actorId` of what the optimization workflow does. */
export const OPTIMIZER_ACTOR = 'SYSTEM_OPTIMIZER';

const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/**
 * Build the entries of an event's history (`FR-12`). They hold IDs and numbers, never names: an entry
 * cannot be changed, so a name in it would outlive the deletion of the guest.
 *
 * @param {{ now: () => string, newId: (prefix: string) => string }} context
 */
export function createHistoryEntries({ now, newId }) {
  const entry = ({ details, ...fields }) =>
    createHistoryEntry({ ...fields, details: capReport(details, MAX_HISTORY_DETAILS_BYTES), id: newId(ID_PREFIX.HISTORY), createdAt: now() });

  return {
    /** @param {Array<{ guest: object, rsvpStatus: string }>} changes  Guests as they were, with the new status. */
    rsvpUpdated(caller, eventId, changes) {
      const parts = Object.values(RSVP_STATUS)
        .map((status) => [changes.filter((change) => change.rsvpStatus === status).length, status])
        .filter(([n]) => n > 0)
        .map(([n, status]) => `${n} ${status.toLowerCase()}`);
      return entry({
        eventId,
        actorId: caller.sub,
        action: HISTORY_ACTION.RSVP_UPDATED,
        summary: `RSVP changed for ${count(changes.length, 'guest')}: ${parts.join(', ')}.`,
        details: { changes: changes.map(({ guest, rsvpStatus }) => ({ guestId: guest.id, from: guest.rsvpStatus, to: rsvpStatus })) },
      });
    },

    /** @param {import('@shaadi/domain').ImportJob} importJob  With its final status and counts. */
    dataImported(caller, importJob) {
      const total = (name) => Object.values(importJob.counts).reduce((sum, counts) => sum + counts[name], 0);
      return entry({
        eventId: importJob.eventId,
        actorId: caller.sub,
        action: HISTORY_ACTION.DATA_IMPORTED,
        summary: `Import: ${count(total('created'), 'record')} created, ${total('skippedExisting')} already there, ${total('failed')} failed.`,
        details: { importId: importJob.id, status: importJob.status, counts: importJob.counts },
      });
    },

    /** @param {import('@shaadi/domain').OptimizationJob} job @param {import('@shaadi/domain').SeatingPlan} plan */
    planComputed(job, plan) {
      const isIncremental = job.mode === OPTIMIZATION_MODE.INCREMENTAL;
      return entry({
        eventId: plan.eventId,
        planId: plan.id,
        actorId: OPTIMIZER_ACTOR,
        action: isIncremental ? HISTORY_ACTION.PLAN_REOPTIMIZED : HISTORY_ACTION.PLAN_GENERATED,
        summary: `Plan ${plan.planNumber} ${isIncremental ? 're-optimized' : 'generated'}: ${count(plan.expectedAssignmentCount, 'guest')} seated, score ${plan.scoreBreakdown.total.toFixed(1)}.`,
        details: { jobId: job.id, requestedBy: job.ownerId, mode: job.mode, parentPlanId: plan.parentPlanId, scoreTotal: plan.scoreBreakdown.total, diffSummary: plan.diffSummary },
      });
    },

    /** @param {{ actorId: string, previousPlanId: string|null, isStale: boolean }} activation */
    planActivated(plan, { actorId, previousPlanId, isStale }) {
      return entry({
        eventId: plan.eventId,
        planId: plan.id,
        actorId,
        action: HISTORY_ACTION.PLAN_ACTIVATED,
        summary: `Plan ${plan.planNumber} activated${isStale ? ', although the event data had changed since it was computed' : ''}.`,
        details: { previousPlanId, previousStatus: plan.status, isStale },
      });
    },

    /**
     * @param {import('@shaadi/domain').SeatingPlan} plan
     * @param {string} type  `ADJUSTMENT_TYPE` value.
     * @param {Array<{ before: object, after: object }>} changes  Assignments of the guests that were adjusted.
     */
    planAdjusted(caller, plan, type, changes) {
      const seat = ({ tableId, seatNumber, isLocked }) => ({ tableId, seatNumber, isLocked });
      const { action, summary } = {
        [ADJUSTMENT_TYPE.MOVE]: { action: HISTORY_ACTION.MANUAL_MOVE, summary: 'Guest moved to another seat' },
        [ADJUSTMENT_TYPE.SWAP]: { action: HISTORY_ACTION.MANUAL_SWAP, summary: 'Two guests swapped seats' },
        [ADJUSTMENT_TYPE.TOGGLE_LOCK]: { action: HISTORY_ACTION.SEAT_LOCK_TOGGLED, summary: changes[0].after.isLocked ? 'Seat locked' : 'Seat unlocked' },
      }[type];
      return entry({
        eventId: plan.eventId,
        planId: plan.id,
        actorId: caller.sub,
        action,
        summary: `${summary} in plan ${plan.planNumber}.`,
        details: { changes: changes.map(({ before, after }) => ({ guestId: before.guestId, from: seat(before), to: seat(after) })) },
      });
    },
  };
}
