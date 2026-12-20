import { useCallback } from 'react';
import { useApi } from '../auth/AuthContext.jsx';
import { useLoad } from './useLoad.js';

/**
 * A plan with everything the backend says about it: its seats, a new validation against the current data,
 * and the comparison with the plan it was made from.
 * @param {string} eventId
 * @param {string|null} planId
 */
export function usePlanResult(eventId, planId) {
  const api = useApi();
  const load = useCallback(
    async (signal) => {
      const { plan, assignments } = await api.getPlan(eventId, planId, { signal });
      if (!assignments) return { plan, assignments: null, validation: null, diff: null, baselineAssignments: null };
      const [validation, diff, baseline] = await Promise.all([
        api.validatePlan(eventId, planId, { signal }),
        plan.parentPlanId ? api.diffPlan(eventId, planId, { signal }) : null,
        plan.parentPlanId ? api.getPlan(eventId, plan.parentPlanId, { signal }) : null,
      ]);
      return { plan, assignments, validation, diff, baselineAssignments: baseline?.assignments ?? null };
    },
    [api, eventId, planId],
  );
  return useLoad(planId ? load : null);
}
