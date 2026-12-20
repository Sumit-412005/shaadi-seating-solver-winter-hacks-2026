import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Feasibility } from '../components/optimization/Feasibility.jsx';
import { JobOutcome } from '../components/optimization/JobOutcome.jsx';
import { JobProgress } from '../components/optimization/JobProgress.jsx';
import { PlanResult } from '../components/optimization/PlanResult.jsx';
import { Button, ButtonLink } from '../components/ui/Button.jsx';
import { Card, PageHeader } from '../components/ui/Card.jsx';
import { EmptyState, ErrorAlert } from '../components/ui/Feedback.jsx';
import { Checkbox } from '../components/ui/Field.jsx';
import { useAction } from '../hooks/useAction.js';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { count } from '../lib/format.js';
import { useEventData } from '../state/EventData.jsx';

function ModeChoice({ value, current, onChange, title, children, disabled = false }) {
  return (
    <label className="flex cursor-pointer gap-3 rounded-xl border border-line p-4 has-checked:border-brand-600 has-checked:bg-brand-50 has-disabled:cursor-not-allowed has-disabled:opacity-60">
      <input type="radio" name="mode" value={value} checked={current === value} disabled={disabled} onChange={() => onChange(value)} className="mt-1 accent-brand-700" />
      <span>
        <span className="font-semibold">{title}</span>
        <span className="mt-0.5 block text-sm text-ink-soft">{children}</span>
      </span>
    </label>
  );
}

export function OptimizePage() {
  useDocumentTitle('Optimize');
  const { eventId, data, plan, job, jobError, isOptimizing, optimize, resumeJob } = useEventData();
  const [chosenMode, setMode] = useState(null);
  const [chosenActivation, setActivation] = useState(null);
  const mode = chosenMode ?? (plan ? 'INCREMENTAL' : 'FULL');
  // A first plan replaces nothing. Later plans are drafts, so that the planner sees the changes before they count.
  const activateOnSuccess = chosenActivation ?? !plan;
  const start = useAction(() => optimize(mode, { activateOnSuccess }));
  const { guests, tables } = data.summary;
  const isFollowing = isOptimizing || Boolean(jobError);

  if (guests.confirmedCount === 0 || tables.totalTables === 0) {
    return (
      <>
        <PageHeader title="Optimize" />
        <Card>
          <EmptyState icon={Sparkles} title="Guests and tables come first" action={<ButtonLink to={`/events/${eventId}`}>Go to the overview</ButtonLink>}>
            The optimizer needs at least one confirmed guest and one table.
          </EmptyState>
        </Card>
      </>
    );
  }
  return (
    <>
      <PageHeader title="Optimize" description={`Finds a seat for ${count(guests.confirmedCount, 'confirmed guest')} at ${count(tables.totalTables, 'table')}. Required rules are never broken; wishes are met as far as possible.`} />
      <div className="mb-5 grid items-start gap-5 xl:grid-cols-[3fr_2fr]">
        <Card title={isFollowing ? 'Optimization is running' : 'Find seats'}>
          {isFollowing ? (
            <JobProgress job={job} error={jobError} onResume={resumeJob} />
          ) : (
            <div className="flex flex-col gap-4">
              <fieldset className="grid gap-3 md:grid-cols-2">
                <legend className="sr-only">Kind of optimization</legend>
                <ModeChoice value="INCREMENTAL" current={mode} onChange={setMode} title="Adjust the active plan" disabled={!plan}>
                  {plan ? 'Seats new guests, frees seats, and moves as few others as possible. Locked seats stay.' : 'Available as soon as there is an active plan.'}
                </ModeChoice>
                <ModeChoice value="FULL" current={mode} onChange={setMode} title="Start from scratch">
                  Looks for the best plan for everybody. Only locked seats stay.
                </ModeChoice>
              </fieldset>
              <Checkbox label="Use the new plan right away" hint="Otherwise it is a draft that you can review first." checked={activateOnSuccess} onChange={setActivation} />
              <ErrorAlert error={start.error} title="The optimization was not started." />
              <div>
                <Button icon={Sparkles} onClick={start.run} isBusy={start.isRunning}>
                  Find seats for {count(guests.confirmedCount, 'guest')}
                </Button>
              </div>
            </div>
          )}
        </Card>
        <Feasibility />
      </div>
      {job && !isFollowing && (
        <section aria-label="Latest result" className="flex flex-col gap-5">
          <h2 className="font-display text-2xl">Latest result</h2>
          <JobOutcome job={job} />
          {job.resultPlanId && <PlanResult planId={job.resultPlanId} />}
        </section>
      )}
    </>
  );
}
