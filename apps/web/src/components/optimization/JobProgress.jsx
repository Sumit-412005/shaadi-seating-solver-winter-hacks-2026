import { isTerminalJobStatus } from '@shaadi/domain';
import { Check, LoaderCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { JOB_STATUS_LABEL, MODE_LABEL } from '../../lib/labels.js';
import { Button } from '../ui/Button.jsx';
import { ErrorAlert } from '../ui/Feedback.jsx';

const STEPS = ['QUEUED', 'VALIDATING', 'RUNNING', 'VERIFYING'];

/** Seconds since the job was created. The clock of this computer may be behind the clock of the server. */
function Elapsed({ since }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="tabular">{Math.max(0, Math.floor((now - Date.parse(since)) / 1000))} s</span>;
}

/**
 * The state of a running job, exactly as the backend reports it. There is no percentage, because the
 * backend does not know one.
 * @param {{ job: object, error: any, onResume: () => void }} props
 */
export function JobProgress({ job, error, onResume }) {
  const current = STEPS.indexOf(job.status);
  if (error) {
    return (
      <div className="flex flex-col items-start gap-3">
        <ErrorAlert error={error} title="The state of the optimization is not known at the moment. It continues on the server." className="w-full" />
        <Button variant="secondary" onClick={onResume}>
          Look again
        </Button>
      </div>
    );
  }
  if (isTerminalJobStatus(job.status)) return null;
  return (
    <div role="status" aria-label="Optimization" className="@container">
      <p className="mb-4 text-sm text-ink-soft">
        {MODE_LABEL[job.mode]} is running on AWS Step Functions · <Elapsed since={job.createdAt} />
      </p>
      <ol className="grid gap-2 @xl:grid-cols-4">
        {STEPS.map((step, i) => {
          const isDone = i < current;
          const isCurrent = i === current;
          return (
            <li key={step} aria-current={isCurrent ? 'step' : undefined} className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-sm ${isCurrent ? 'border-brand-600 bg-brand-50 font-semibold' : 'border-line'} ${isDone || isCurrent ? '' : 'text-ink-faint'}`}>
              <span className={`grid size-6 shrink-0 place-items-center rounded-full text-xs ${isDone ? 'bg-brand-700 text-white' : 'bg-plain-50'}`}>
                {isDone ? <Check aria-hidden className="size-3.5" /> : isCurrent ? <LoaderCircle aria-hidden className="size-4 animate-spin text-brand-700" /> : i + 1}
              </span>
              {JOB_STATUS_LABEL[step]}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
