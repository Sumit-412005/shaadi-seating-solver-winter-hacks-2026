import { useEventData } from '../../state/EventData.jsx';
import { nextStepOf } from '../../lib/nextStep.js';
import { ButtonLink } from '../ui/Button.jsx';
import { Alert } from '../ui/Feedback.jsx';

/** Says when the active plan no longer fits the guest list. */
export function PlanBanner({ className }) {
  const { eventId, data, plan, view } = useEventData();
  const step = nextStepOf({ summary: data.summary, plan, view });
  if (step.kind !== 'REOPTIMIZE') return null;
  return (
    <Alert
      tone="note"
      title={step.title}
      className={className}
      action={
        <ButtonLink to={`/events/${eventId}/rsvp`} size="sm" variant="secondary">
          Re-optimize
        </ButtonLink>
      }
    >
      {step.text}
    </Alert>
  );
}
