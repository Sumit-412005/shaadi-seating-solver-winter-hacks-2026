import { CircleCheck, CircleX } from 'lucide-react';
import { useApi } from '../../auth/AuthContext.jsx';
import { useAction } from '../../hooks/useAction.js';
import { useState } from 'react';
import { FEASIBILITY_LABEL } from '../../lib/labels.js';
import { withNames } from '../../lib/seating.js';
import { useEventData } from '../../state/EventData.jsx';
import { Button } from '../ui/Button.jsx';
import { Card } from '../ui/Card.jsx';
import { Alert, ErrorAlert } from '../ui/Feedback.jsx';
import { LockedSeats } from './LockedSeats.jsx';

const RESULT = {
  FEASIBLE: ['good', 'Nothing speaks against a plan'],
  INFEASIBLE: ['bad', 'No plan is possible with these tables'],
  INVALID_INPUT: ['bad', 'The event data is not valid'],
};

/** Ask the backend whether there are enough seats of each kind, without starting a job. */
export function Feasibility() {
  const { eventId, data, view, refresh } = useEventData();
  const api = useApi();
  const [latest, setLatest] = useState(null);
  const check = useAction(async () => {
    const answer = await api.checkFeasibility(eventId);
    setLatest(answer);
    // The event was changed somewhere else, so the other numbers on the screen are older.
    if (answer.inputDataVersion > data.summary.dataVersion) await refresh();
  });
  const isOvertaken = latest !== null && latest.inputDataVersion < data.summary.dataVersion;
  const report = isOvertaken ? null : latest?.report;
  return (
    <Card
      title="Check the numbers first"
      description="Compares the needs of the guests with the seats of each kind."
      action={
        <Button variant="secondary" size="sm" onClick={check.run} isBusy={check.isRunning}>
          {latest ? 'Check again' : 'Check'}
        </Button>
      }
    >
      <ErrorAlert error={check.error} title="The check did not work." />
      {isOvertaken && !check.error && <Alert tone="note">The event has changed since the last check.</Alert>}
      {report && (
        <div className="flex flex-col gap-3">
          <Alert tone={RESULT[report.outcome][0]} title={RESULT[report.outcome][1]}>
            {[...new Set(report.inputErrors.map(({ message }) => message))].slice(0, 5).map((message) => (
              <p key={message}>{withNames(message, view)}</p>
            ))}
          </Alert>
          <ul className="divide-y divide-line text-sm">
            {report.checks.map(({ check: id, status, required, available }) => (
              <li key={id} className="flex items-center gap-3 py-2">
                {status === 'PASSED' ? <CircleCheck aria-label="Enough" className="size-4 shrink-0 text-good-700" /> : <CircleX aria-label="Not enough" className="size-4 shrink-0 text-bad-600" />}
                <span className="flex-1">{FEASIBILITY_LABEL[id]}</span>
                <span className="tabular text-ink-soft">
                  {required} needed, {available} there
                </span>
              </li>
            ))}
          </ul>
          <LockedSeats report={report} isWithoutPlan={report.outcome === 'INFEASIBLE'} />
          {report.warnings.map(({ message }) => (
            <Alert key={message} tone="note">
              {message}
            </Alert>
          ))}
        </div>
      )}
    </Card>
  );
}
