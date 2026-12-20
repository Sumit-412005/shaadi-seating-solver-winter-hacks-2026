import { CircleCheck, CircleX } from 'lucide-react';
import { useMemo, useState } from 'react';
import { usePlanResult } from '../../hooks/usePlanResult.js';
import { count, formatDuration, formatNumber, formatPercent, formatTime } from '../../lib/format.js';
import { HARD_RULES, MODE_LABEL, PLAN_STATUS_LABEL, SOFT_PREFERENCES } from '../../lib/labels.js';
import { filterGuests, guestName, seatsByGuest, withNames } from '../../lib/seating.js';
import { useEventData } from '../../state/EventData.jsx';
import { Badge } from '../ui/Badge.jsx';
import { Card } from '../ui/Card.jsx';
import { Alert, ErrorAlert, Loading } from '../ui/Feedback.jsx';
import { SearchField } from '../ui/Field.jsx';
import { Meter } from '../ui/Meter.jsx';
import { ActivatePlan } from './ActivatePlan.jsx';
import { PlanChanges } from './PlanChanges.jsx';

const EXPLANATIONS_SHOWN = 6;
const MAX_VIOLATIONS = 10;

/** The answer of the validation in the backend, for each required rule. */
export function ValidationCard({ validation }) {
  const { view } = useEventData();
  const { isValid, isStale, violations, violationCounts, inputErrors, validationSummary } = validation;
  return (
    <Card title="Required rules" description="Checked by the server just now, with the current guests and tables.">
      <Alert
        tone={isValid ? 'good' : 'bad'}
        title={isValid ? `Valid: all ${HARD_RULES.length} required rules are met` : violations.length > 0 ? `Not valid with the current data: ${count(violations.length, 'violation')}` : 'The event data is not valid'}
        className="mb-3"
      >
        {formatNumber(validationSummary.seatedCount)} of {count(validationSummary.confirmedCount, 'confirmed guest')} seated.
        {isStale && ' The guest list has changed since this plan was computed.'}
      </Alert>
      <ul className="divide-y divide-line text-sm">
        {HARD_RULES.map(([id, text]) => {
          const broken = violationCounts[id];
          return (
            <li key={id} className="flex items-center gap-3 py-2">
              {broken === 0 ? <CircleCheck aria-label="Met" className="size-4 shrink-0 text-good-700" /> : <CircleX aria-label={broken === undefined ? 'Not checked' : 'Broken'} className={`size-4 shrink-0 ${broken === undefined ? 'text-ink-faint' : 'text-bad-600'}`} />}
              <span className="flex-1">{text}</span>
              <span className="tabular text-ink-faint">{broken === undefined ? 'not checked' : broken === 0 ? id : count(broken, 'violation')}</span>
            </li>
          );
        })}
      </ul>
      {[...violations, ...inputErrors].length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="font-medium text-brand-700">Show the violations</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-soft">
            {[...new Set([...violations, ...inputErrors].map(({ message }) => message))].slice(0, MAX_VIOLATIONS).map((message) => (
              <li key={message}>{withNames(message, view)}</li>
            ))}
            {violations.length > MAX_VIOLATIONS && <li>… and {violations.length - MAX_VIOLATIONS} more</li>}
          </ul>
        </details>
      )}
    </Card>
  );
}

/** How well the plan meets the wishes. @param {{ score: { total: number, components: object, weights: object } }} props */
export function ScoreCard({ score }) {
  return (
    <Card title="Wishes" description="The optimizer meets them as far as the required rules allow.">
      <p className="mb-4">
        <span className="tabular text-4xl font-semibold tracking-tight">{score.total.toFixed(1)}</span> <span className="text-ink-soft">of 100 points</span>
      </p>
      <ul className="flex flex-col gap-3 text-sm">
        {SOFT_PREFERENCES.map(([id, text]) => {
          const value = score.components[id];
          if (value === null || value === undefined) return null;
          return (
            <li key={id}>
              <p className="mb-1 flex justify-between gap-3">
                <span>{text}</span>
                <span className="tabular text-ink-soft">
                  {formatPercent(value)} <span className="text-ink-faint">· weight {score.weights[id]}</span>
                </span>
              </p>
              <Meter value={Math.round(value * 100)} max={100} label={text} />
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** Why guests sit where they sit, in the words of the optimizer (`FR-13`). */
function ExplanationsCard({ assignments }) {
  const { data, view } = useEventData();
  const [search, setSearch] = useState('');
  const seats = useMemo(() => seatsByGuest(assignments), [assignments]);
  const found = useMemo(() => {
    const seated = filterGuests(data.guests, view, { search }).filter((guest) => seats.has(guest.id));
    // Without a search, the guests with a required need are the more interesting examples.
    return search.trim() ? seated : seated.toSorted((a, b) => Number(b.requiresWheelchair || b.requiresWarmSeating) - Number(a.requiresWheelchair || a.requiresWarmSeating));
  }, [data.guests, view, search, seats]);
  return (
    <Card title="Why guests sit where they sit" action={<SearchField label="Find a guest" value={search} onChange={setSearch} className="w-full sm:w-60" />}>
      <ul className="divide-y divide-line text-sm">
        {found.slice(0, EXPLANATIONS_SHOWN).map((guest) => {
          const seat = seats.get(guest.id);
          return (
            <li key={guest.id} className="grid gap-x-4 gap-y-0.5 py-2.5 sm:grid-cols-[14rem_1fr]">
              <p>
                <span className="font-medium">{guestName(guest)}</span>
                <span className="block text-[13px] text-ink-faint">
                  {view.tableById.get(seat.tableId)?.label}, seat {seat.seatNumber}
                </span>
              </p>
              <p className="text-ink-soft">{seat.explanationSummary ?? 'No explanation was stored.'}</p>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-[13px] text-ink-faint">{found.length === 0 ? 'No seated guest fits this search.' : `${Math.min(EXPLANATIONS_SHOWN, found.length)} of ${count(found.length, 'guest')}. Search for a name to see others.`}</p>
    </Card>
  );
}

/** A plan with the judgement of the backend, its changes and its explanations. @param {{ planId: string }} props */
export function PlanResult({ planId }) {
  const { eventId, plan: activePlan, data, refresh } = useEventData();
  const { data: result, error, isLoading, reload } = usePlanResult(eventId, planId);
  if (error) return <ErrorAlert error={error} title="The plan could not be loaded." onRetry={reload} />;
  if (!result) return <Loading label="Loading the plan…" />;
  const { plan, assignments, validation, diff, baselineAssignments } = result;
  if (!assignments) return <Alert tone="note" title={`Plan ${plan.planNumber}: ${PLAN_STATUS_LABEL[plan.status].toLowerCase()}`}>This plan did not pass its verification, so its seats are not shown.</Alert>;
  // The active plan may have changed since this result was loaded.
  const shownPlan = { ...plan, status: activePlan?.id === plan.id ? 'ACTIVE' : plan.status === 'ACTIVE' ? 'ARCHIVED' : plan.status };
  const isOutdated = validation.currentDataVersion !== data.summary.dataVersion;
  // Either of the two can be the older one.
  const checkAgain = () => {
    refresh();
    reload();
  };

  return (
    <div className="flex flex-col gap-5" aria-busy={isLoading || undefined}>
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="flex flex-wrap items-center gap-2 text-xl font-semibold">
              Plan {plan.planNumber} <Badge tone={shownPlan.status === 'ACTIVE' ? 'bg-good-50 text-good-700' : undefined}>{PLAN_STATUS_LABEL[shownPlan.status]}</Badge>
            </h2>
            <p className="mt-1 text-sm text-ink-soft">
              {MODE_LABEL[plan.sourceMode]} · {count(plan.expectedAssignmentCount, 'guest')} seated · found in {formatDuration(plan.solverRun.computeMs)} · {formatTime(plan.createdAt)}
            </p>
          </div>
          <ActivatePlan plan={shownPlan} onAnswered={reload} />
        </div>
        {isOutdated && (
          <p className="mt-3 text-sm text-note-800">
            The guest list has changed since this page was loaded.{' '}
            <button type="button" onClick={checkAgain} className="font-medium underline underline-offset-4">
              Check the plan again
            </button>
          </p>
        )}
      </Card>
      {diff && <PlanChanges diff={diff} assignments={assignments} baselineAssignments={baselineAssignments} />}
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <ValidationCard validation={validation} />
        <ScoreCard score={plan.scoreBreakdown} />
      </div>
      <ExplanationsCard assignments={assignments} />
    </div>
  );
}
