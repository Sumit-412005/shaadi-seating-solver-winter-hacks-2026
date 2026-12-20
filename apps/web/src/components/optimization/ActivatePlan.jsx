import { CircleCheck } from 'lucide-react';
import { useApi } from '../../auth/AuthContext.jsx';
import { useAction } from '../../hooks/useAction.js';
import { useEventData } from '../../state/EventData.jsx';
import { useNotify } from '../../state/Notices.jsx';
import { Button } from '../ui/Button.jsx';
import { Alert, ErrorAlert } from '../ui/Feedback.jsx';

/**
 * Make a plan the active one. The backend checks it again and refuses a plan that breaks a rule. A plan that
 * is older than the guest list but still valid needs a second, explicit decision (`ADR-018`).
 * @param {{ plan: object, onAnswered: () => void }} props  `onAnswered` loads the plan again. After a refusal too, because it may have another version now.
 */
export function ActivatePlan({ plan, onAnswered }) {
  const { eventId, refresh } = useEventData();
  const api = useApi();
  const notify = useNotify();
  const activate = useAction(async ({ acceptStale = false } = {}) => {
    try {
      await api.activatePlan(eventId, plan.id, { planVersion: plan.version, ...(acceptStale ? { acceptStale } : {}), ...(plan.status === 'ARCHIVED' ? { restoreArchived: true } : {}) });
      notify(`Plan ${plan.planNumber} is now the active plan.`);
    } finally {
      await refresh(['event', 'summary']);
      onAnswered();
    }
  });

  if (plan.status === 'ACTIVE') return <Alert tone="good" title="This is the active plan" />;
  if (!['DRAFT', 'ARCHIVED'].includes(plan.status)) return null;
  const isStale = activate.error?.code === 'PLAN_STALE';
  return (
    <div className="flex flex-col gap-3">
      {isStale ? (
        <Alert
          tone="note"
          title="The event has changed since this plan was computed"
          action={
            <Button size="sm" variant="secondary" isBusy={activate.isRunning} onClick={() => activate.run({ acceptStale: true })}>
              Use it anyway
            </Button>
          }
        >
          The server checked it again and it still meets all required rules, but a new plan may be better.
        </Alert>
      ) : (
        <ErrorAlert error={activate.error} title="The plan was not activated." />
      )}
      <div>
        <Button icon={CircleCheck} isBusy={activate.isRunning} onClick={() => activate.run()}>
          {plan.status === 'ARCHIVED' ? 'Go back to this plan' : 'Use this plan'}
        </Button>
      </div>
    </div>
  );
}
