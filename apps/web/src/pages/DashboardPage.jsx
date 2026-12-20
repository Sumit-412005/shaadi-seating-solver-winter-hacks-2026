import { Accessibility, Armchair, ArrowRight, CircleCheck, CircleHelp, CircleX, Flame, Pencil, Sparkles, UserRoundCheck, UserRoundX, UsersRound, Utensils } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Link } from 'react-router';
import { useApi } from '../auth/AuthContext.jsx';
import { EventForm } from '../components/events/EventForm.jsx';
import { EventSetup } from '../components/events/EventSetup.jsx';
import { JobProgress } from '../components/optimization/JobProgress.jsx';
import { NeedBadges } from '../components/ui/Badge.jsx';
import { Button, ButtonLink } from '../components/ui/Button.jsx';
import { Card, PageHeader, StatTile } from '../components/ui/Card.jsx';
import { Alert, ErrorAlert, Loading } from '../components/ui/Feedback.jsx';
import { Meter } from '../components/ui/Meter.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { useLoad } from '../hooks/useLoad.js';
import { count, formatDay, formatNumber, formatTime } from '../lib/format.js';
import { isOvertaken } from '../lib/jobPolling.js';
import { JOB_STATUS_LABEL, MODE_LABEL } from '../lib/labels.js';
import { nextStepOf } from '../lib/nextStep.js';
import { guestName, isWarm, seatsOfTable } from '../lib/seating.js';
import { useEventData } from '../state/EventData.jsx';

const MAX_UNSEATED = 6;

const NEXT_PAGE = {
  ADD_TABLES: ['tables', 'Add tables', Utensils],
  OPTIMIZE: ['optimize', 'Find seats', Sparkles],
  REOPTIMIZE: ['rsvp', 'Re-optimize', UserRoundCheck],
};

function NextStep({ step, eventId }) {
  const [path, label, icon] = NEXT_PAGE[step.kind] ?? ['seating', 'Open the seating plan', Armchair];
  return (
    <Alert
      tone={step.kind === 'NONE' ? 'good' : step.kind === 'REOPTIMIZE' ? 'note' : 'info'}
      title={step.title}
      className="mb-6 !p-4"
      action={
        <ButtonLink to={`/events/${eventId}/${path}`} icon={icon} size="sm" variant={step.kind === 'NONE' ? 'secondary' : 'primary'}>
          {label}
        </ButtonLink>
      }
    >
      {step.text}
    </Alert>
  );
}

function PlanCard() {
  const { eventId, data, view, plan, job, jobError, isOptimizing, resumeJob } = useEventData();
  if (isOptimizing || jobError) {
    return (
      <Card title="Optimization">
        <JobProgress job={job} error={jobError} onResume={resumeJob} />
      </Card>
    );
  }
  const hasChangedSince = job !== null && isOvertaken(job, data.summary);
  return (
    <Card title="Seating plan" description={plan ? `Plan ${plan.planNumber}, ${formatTime(plan.createdAt)}` : undefined}>
      {plan ? (
        <dl className="grid grid-cols-2 gap-4 text-sm">
          <div>
            <dt className="text-ink-soft">Required rules</dt>
            <dd className="mt-0.5 flex items-center gap-1.5 font-semibold">
              {plan.isStale ? (
                <>
                  <CircleHelp aria-hidden className="size-4 text-note-800" /> Verified for older data
                </>
              ) : plan.validationSummary.isValid ? (
                <>
                  <CircleCheck aria-hidden className="size-4 text-good-700" /> All met
                </>
              ) : (
                <>
                  <CircleX aria-hidden className="size-4 text-bad-600" /> {count(plan.validationSummary.violationCount, 'violation')}
                </>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-ink-soft">Wishes</dt>
            <dd className="tabular mt-0.5 font-semibold">{plan.scoreBreakdown.total.toFixed(1)} of 100 points</dd>
          </div>
          <div>
            <dt className="text-ink-soft">Seated guests</dt>
            <dd className="tabular mt-0.5 font-semibold">{formatNumber(view.seatedGuests.length)}</dd>
          </div>
          <div>
            <dt className="text-ink-soft">Latest optimization</dt>
            <dd className="mt-0.5 font-semibold">
              {job ? JOB_STATUS_LABEL[job.status] : 'None'}
              {hasChangedSince && <span className="block text-[13px] font-normal text-ink-faint">The event has changed since then.</span>}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="text-sm text-ink-soft">{job ? `The latest run (${MODE_LABEL[job.mode].toLowerCase()}): ${JOB_STATUS_LABEL[job.status].toLowerCase()}.${hasChangedSince ? ' The event has changed since then.' : ''}` : 'The optimizer has not run yet.'}</p>
      )}
      {plan && (
        <Link to={`/events/${eventId}/plans/${plan.id}`} className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-brand-700 underline-offset-4 hover:underline">
          Result and explanations <ArrowRight aria-hidden className="size-4" />
        </Link>
      )}
    </Card>
  );
}

/** How many seats of a kind are taken. */
const Occupancy = ({ icon: Icon, label, taken, total, tone, iconTone }) => (
  <li>
    <p className="mb-1 flex items-center justify-between gap-3 text-sm">
      <span className="flex items-center gap-2">
        <Icon aria-hidden className={`size-4 ${iconTone}`} /> {label}
      </span>
      <span className="tabular text-ink-soft">
        {formatNumber(taken)} of {formatNumber(total)}
      </span>
    </p>
    <Meter value={taken} max={total} label={label} tone={tone} />
  </li>
);

function SeatsCard() {
  const { data, view } = useEventData();
  const { tables } = data.summary;
  const warm = data.tables.filter(isWarm).reduce((sum, table) => sum + view.seatsAt.get(table.id).size, 0);
  const wheelchair = data.tables.flatMap((table) => seatsOfTable(table, view)).filter(({ seat, slotType }) => seat && slotType === 'WHEELCHAIR').length;
  return (
    <Card title="Seats taken">
      <ul className="flex flex-col gap-4">
        <Occupancy icon={Armchair} label="All seats" taken={view.assigned} total={tables.totalCapacity} tone="bg-brand-600" iconTone="text-brand-700" />
        <Occupancy icon={Flame} label="Seats at warm tables" taken={warm} total={tables.warmCapacity} tone="bg-warm-600" iconTone="text-warm-600" />
        <Occupancy icon={Accessibility} label="Wheelchair seats" taken={wheelchair} total={tables.totalWheelchairSlots} tone="bg-wheel-600" iconTone="text-wheel-600" />
      </ul>
      <p className="mt-4 text-[13px] text-ink-faint">
        {count(data.summary.guests.confirmedWarm, 'confirmed guest')} {data.summary.guests.confirmedWarm === 1 ? 'needs' : 'need'} warmth, {formatNumber(data.summary.guests.confirmedWheelchair)} a wheelchair seat. Free wheelchair seats can be used by others.
      </p>
    </Card>
  );
}

function UnseatedCard() {
  const { eventId, plan, view } = useEventData();
  if (!plan || view.unseatedGuests.length === 0) return null;
  return (
    <Card title="Waiting for a seat" action={<Link to={`/events/${eventId}/guests?rsvp=CONFIRMED&seated=NO`} className="text-sm font-medium text-brand-700 underline-offset-4 hover:underline">Show all</Link>}>
      <ul className="divide-y divide-line text-sm">
        {view.unseatedGuests.slice(0, MAX_UNSEATED).map((guest) => (
          <li key={guest.id} className="flex flex-wrap items-center gap-2 py-2">
            <span className="font-medium">{guestName(guest)}</span>
            <span className="text-ink-faint">{view.familyById.get(guest.familyId)?.name}</span>
            <NeedBadges guest={guest} />
          </li>
        ))}
      </ul>
      {view.unseatedGuests.length > MAX_UNSEATED && <p className="mt-2 text-[13px] text-ink-faint">… and {view.unseatedGuests.length - MAX_UNSEATED} more</p>}
    </Card>
  );
}

function RecentCard() {
  const { eventId, data } = useEventData();
  const api = useApi();
  const { dataVersion, activePlan } = data.summary;
  const activePlanVersion = activePlan && `${activePlan.id} ${activePlan.version}`;
  const load = useCallback(
    (signal) => api.listHistory(eventId, { limit: 5, signal }),
    // The history has grown when one of the last two has changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, eventId, dataVersion, activePlanVersion],
  );
  const { data: history, error, reload } = useLoad(load);
  return (
    <Card title="Latest changes" action={<Link to={`/events/${eventId}/history`} className="text-sm font-medium text-brand-700 underline-offset-4 hover:underline">History</Link>}>
      <ErrorAlert error={error} onRetry={reload} />
      {!history && !error && <Loading className="py-6" />}
      {history?.entries.length === 0 && <p className="text-sm text-ink-soft">Nothing yet.</p>}
      <ul className="flex flex-col gap-3 text-sm">
        {history?.entries.map((entry) => (
          <li key={entry.id}>
            <p>{entry.summary}</p>
            <p className="text-[13px] text-ink-faint">{formatTime(entry.createdAt)}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** The name of the event with its date and place, which can be changed here. */
function EventHeader() {
  const { eventId, data, refresh } = useEventData();
  const { event } = data;
  const api = useApi();
  const [isEditing, setIsEditing] = useState(false);
  const save = async (values) => {
    try {
      await api.updateEvent(eventId, { ...values, version: event.version });
    } finally {
      await refresh(['event']);
    }
    setIsEditing(false);
  };
  return (
    <>
      <PageHeader title={event.name} description={[formatDay(event.eventDate), event.venueName].filter(Boolean).join(' · ')}>
        <Button variant="secondary" icon={Pencil} onClick={() => setIsEditing(true)}>
          Edit event
        </Button>
      </PageHeader>
      {isEditing && <EventForm event={event} onSave={save} onClose={() => setIsEditing(false)} />}
    </>
  );
}

export function DashboardPage() {
  useDocumentTitle('Overview');
  const { eventId, data, plan, view } = useEventData();
  const { summary } = data;
  const { guests, tables } = summary;
  const step = nextStepOf({ summary, plan, view });

  if (step.kind === 'ADD_GUESTS') {
    return (
      <>
        <EventHeader />
        <EventSetup />
      </>
    );
  }
  return (
    <>
      <EventHeader />
      <NextStep step={step} eventId={eventId} />
      <dl className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Guests" value={formatNumber(guests.totalGuests)} hint={`in ${count(summary.families.totalFamilies, 'family', 'families')}`} icon={UsersRound} />
        <StatTile label="Confirmed" value={formatNumber(guests.confirmedCount)} icon={CircleCheck} tone="text-good-700" />
        <StatTile label="Pending" value={formatNumber(guests.pendingCount)} hint="have not answered" icon={CircleHelp} tone="text-note-800" />
        <StatTile label="Declined" value={formatNumber(guests.declinedCount)} icon={CircleX} tone="text-ink-faint" />
        <StatTile label="Tables" value={formatNumber(tables.totalTables)} hint={count(tables.totalCapacity, 'seat')} icon={Utensils} />
        <StatTile label="Seated" value={formatNumber(view.seatedGuests.length)} hint={plan ? `by plan ${plan.planNumber}` : 'no active plan'} icon={Armchair} />
        <StatTile label="Without a seat" value={formatNumber(view.unseatedGuests.length)} hint="confirmed guests" icon={UserRoundX} tone={view.unseatedGuests.length > 0 ? 'text-bad-600' : 'text-ink-faint'} />
        <StatTile label="Free seats" value={formatNumber(view.available)} icon={Armchair} tone="text-ink-faint" />
      </dl>
      <div className="grid gap-5 xl:grid-cols-2">
        <PlanCard />
        <SeatsCard />
        <UnseatedCard />
        <RecentCard />
      </div>
    </>
  );
}
