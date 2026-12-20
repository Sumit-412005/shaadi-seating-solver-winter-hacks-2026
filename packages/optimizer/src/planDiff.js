import { canonicalizeAssignments, compareIds } from '@shaadi/domain';

/**
 * First assignment per guest in canonical order (the validator's convention for duplicates).
 * @param {Array<object>} assignments
 * @returns {Map<string, object>}
 */
function firstByGuest(assignments) {
  const map = new Map();
  const wellShaped = (Array.isArray(assignments) ? assignments : []).filter(
    (a) => a && typeof a === 'object' && typeof a.guestId === 'string' && a.guestId.length > 0,
  );
  for (const a of canonicalizeAssignments(wellShaped)) {
    if (!map.has(a.guestId)) map.set(a.guestId, a);
  }
  return map;
}

/**
 * @typedef {Object} PlanDiff
 * @property {import('@shaadi/domain').PlanDiffSummary} summary  Counts stored on the plan (`diffSummary`).
 * @property {{
 *   added: Array<string>,
 *   removed: Array<string>,
 *   moved: Array<{ guestId: string, fromTableId: string, toTableId: string, fromSeatNumber: number, toSeatNumber: number }>,
 *   reseated: Array<{ guestId: string, tableId: string, fromSeatNumber: number, toSeatNumber: number }>,
 *   unchanged: Array<string>
 * }} details
 */

/**
 * Compare a new plan with its baseline (`ARCHITECTURE.md` §8.6, `FR-10`).
 * - `added`: seated now, not in the baseline; `removed`: in the baseline, not seated now;
 * - `moved`: table changed; `reseated`: same table, different seat; `unchanged`: same seat;
 * - `churnRate = moved / |guests in both plans|` (0 when no guest is in both);
 * - `unlockedDueToInvalidity`: guest IDs whose locks were dropped because they became invalid.
 *
 * @param {{
 *   baselineAssignments?: Array<object>,
 *   assignments?: Array<object>,
 *   unlockedDueToInvalidity?: Array<string>
 * }} params
 * @returns {PlanDiff}
 */
export function computePlanDiff({ baselineAssignments = [], assignments = [], unlockedDueToInvalidity = [] }) {
  const before = firstByGuest(baselineAssignments);
  const after = firstByGuest(assignments);

  const added = [];
  const removed = [];
  const moved = [];
  const reseated = [];
  const unchanged = [];

  for (const [guestId, next] of after) {
    const prev = before.get(guestId);
    if (!prev) {
      added.push(guestId);
    } else if (prev.tableId !== next.tableId) {
      moved.push({
        guestId,
        fromTableId: prev.tableId,
        toTableId: next.tableId,
        fromSeatNumber: prev.seatNumber,
        toSeatNumber: next.seatNumber,
      });
    } else if (prev.seatNumber !== next.seatNumber) {
      reseated.push({ guestId, tableId: next.tableId, fromSeatNumber: prev.seatNumber, toSeatNumber: next.seatNumber });
    } else {
      unchanged.push(guestId);
    }
  }
  for (const guestId of before.keys()) {
    if (!after.has(guestId)) removed.push(guestId);
  }

  const inBoth = moved.length + reseated.length + unchanged.length;
  const unlocked = [...new Set(unlockedDueToInvalidity)].sort(compareIds);

  return {
    summary: {
      added: added.length,
      removed: removed.length,
      moved: moved.length,
      reseated: reseated.length,
      unchanged: unchanged.length,
      unlockedDueToInvalidity: unlocked,
      churnRate: inBoth === 0 ? 0 : moved.length / inBoth,
    },
    details: {
      added: added.sort(compareIds),
      removed: removed.sort(compareIds),
      moved,
      reseated,
      unchanged,
    },
  };
}
