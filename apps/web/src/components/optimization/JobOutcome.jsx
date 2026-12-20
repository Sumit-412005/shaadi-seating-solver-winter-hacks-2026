import { FEASIBILITY_LABEL, JOB_STATUS_LABEL } from '../../lib/labels.js';
import { count } from '../../lib/format.js';
import { isOvertaken } from '../../lib/jobPolling.js';
import { guestName, withNames } from '../../lib/seating.js';
import { useEventData } from '../../state/EventData.jsx';
import { Alert } from '../ui/Feedback.jsx';
import { LockedSeats } from './LockedSeats.jsx';

const TEXT = {
  INVALID_INPUT: 'Correct the data below and start again.',
  INFEASIBLE: 'It is proven that the required rules cannot all be met with these tables. Nothing was changed.',
  NO_SOLUTION_FOUND: 'The search ended without a plan that meets all required rules. That does not prove that there is none. Nothing was changed.',
};

const MAX_LISTED = 8;

function List({ items }) {
  if (items.length === 0) return null;
  return (
    <ul className="mt-2 list-disc space-y-1 pl-4">
      {/* Two guests can have the same name. */}
      {items.slice(0, MAX_LISTED).map((item, index) => (
        <li key={index}>{item}</li>
      ))}
      {items.length > MAX_LISTED && <li>… and {items.length - MAX_LISTED} more</li>}
    </ul>
  );
}

/** Why a job ended without a plan, or why its plan is not active although that was asked for. @param {{ job: object }} props */
export function JobOutcome({ job }) {
  const { data, view } = useEventData();
  if (job.status === 'SUCCEEDED') {
    const activation = job.diagnostics?.activation;
    if (!activation || activation.activated !== false) return null;
    return (
      <Alert tone="note" title="The new plan was not activated">
        {activation.message}
      </Alert>
    );
  }
  if (isOvertaken(job, data.summary)) {
    return (
      <Alert tone="note" title={`Earlier result: ${JOB_STATUS_LABEL[job.status]}.`}>
        The event has changed since this run, so its reasons may be gone. Check the numbers or start again for a current answer.
      </Alert>
    );
  }
  const blockers = job.feasibilityReport?.blockers ?? [];
  const inputErrors = job.feasibilityReport?.inputErrors ?? [];
  const unplaced = (job.diagnostics?.unplacedGuestIds ?? []).map((id) => guestName(view.guestById.get(id)));
  return (
    <Alert tone="bad" title={`${JOB_STATUS_LABEL[job.status]}.`}>
      <p>{TEXT[job.status] ?? job.errorMessage ?? 'The optimization stopped because of an error. Try again.'}</p>
      <List items={blockers.map(({ check, required, available, deficit }) => `${FEASIBILITY_LABEL[check]}: ${required} needed, ${available} available, ${deficit} missing.`)} />
      <List items={[...new Set(inputErrors.map(({ message }) => withNames(message, view)))]} />
      {unplaced.length > 0 && (
        <>
          <p className="mt-2">No seat was found for {count(unplaced.length, 'guest')}:</p>
          <List items={unplaced} />
        </>
      )}
      {['INFEASIBLE', 'NO_SOLUTION_FOUND'].includes(job.status) && <LockedSeats report={job.feasibilityReport} hasNumbers={blockers.length > 0} isWithoutPlan />}
    </Alert>
  );
}
