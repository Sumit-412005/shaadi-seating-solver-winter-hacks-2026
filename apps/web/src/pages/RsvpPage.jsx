import { DOMAIN_LIMITS } from '@shaadi/domain';
import { Sparkles, UserRoundCheck } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApi } from '../auth/AuthContext.jsx';
import { JobOutcome } from '../components/optimization/JobOutcome.jsx';
import { JobProgress } from '../components/optimization/JobProgress.jsx';
import { PlanResult } from '../components/optimization/PlanResult.jsx';
import { FamilyRsvp } from '../components/rsvp/FamilyRsvp.jsx';
import { Button, ButtonLink } from '../components/ui/Button.jsx';
import { Card, PageHeader } from '../components/ui/Card.jsx';
import { Alert, EmptyState, ErrorAlert } from '../components/ui/Feedback.jsx';
import { Checkbox, SearchField } from '../components/ui/Field.jsx';
import { useAction } from '../hooks/useAction.js';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { isOutdated } from '../lib/errors.js';
import { count } from '../lib/format.js';
import { RSVP_LABEL } from '../lib/labels.js';
import { familiesWithMembers, guestName } from '../lib/seating.js';
import { useEventData } from '../state/EventData.jsx';

const FAMILIES_SHOWN = 8;
const MAX_CHANGES = DOMAIN_LIMITS.MAX_BATCH_RSVP_UPDATES;

/** The last step: adapt the plan to the RSVPs that are stored. */
function ReoptimizeCard({ hasChanges, onStart, start }) {
  const { eventId, plan, view, job, jobError, isOptimizing, resumeJob } = useEventData();
  if (isOptimizing || jobError) {
    return (
      <Card title="Re-optimizing">
        <JobProgress job={job} error={jobError} onResume={resumeJob} />
      </Card>
    );
  }
  const [arriving, leaving] = [view.unseatedGuests.length, view.seatsToRelease.length];
  return (
    <Card title="2. Update the seating">
      {!plan ? (
        <>
          <p className="mb-3 text-sm text-ink-soft">There is no active plan that could be adjusted.</p>
          <ButtonLink to={`/events/${eventId}/optimize`} icon={Sparkles}>
            Find seats
          </ButtonLink>
        </>
      ) : (
        <div className="flex flex-col gap-3 text-sm">
          {plan.isStale ? (
            <ul className="list-disc space-y-1 pl-4">
              <li>{count(arriving, 'confirmed guest')} without a seat</li>
              <li>{count(leaving, 'seat')} held for guests who are not coming</li>
            </ul>
          ) : (
            <p className="text-ink-soft">The active plan fits the current RSVPs.</p>
          )}
          <ErrorAlert error={start.error} title="The re-optimization was not started." />
          <div>
            <Button icon={Sparkles} onClick={onStart} isBusy={start.isRunning} disabled={!plan.isStale || hasChanges}>
              Re-optimize the seating
            </Button>
          </div>
          {hasChanges && <p className="text-[13px] text-ink-faint">Save the RSVP changes first.</p>}
        </div>
      )}
    </Card>
  );
}

/**
 * Late RSVPs (`FR-10`, `FR-16`): change the answers of one or more families at once, let the backend adapt
 * the plan with as few moves as possible, then review what changed.
 */
export function RsvpPage() {
  useDocumentTitle('Late RSVPs');
  const { eventId, view, job, isOptimizing, jobError, refresh, optimize } = useEventData();
  const api = useApi();
  const [search, setSearch] = useState('');
  const [onlyPending, setOnlyPending] = useState(true);
  const [chosen, setChosen] = useState(() => new Map());
  const [saved, setSaved] = useState(null);
  const [ownJobId, setOwnJobId] = useState(null);

  // Somebody else can have deleted a guest, or stored the same answer, since it was chosen here.
  const changes = useMemo(() => new Map([...chosen].filter(([id, status]) => view.guestById.has(id) && view.guestById.get(id).rsvpStatus !== status)), [chosen, view]);

  const families = useMemo(() => familiesWithMembers(view, { search, onlyPending: onlyPending && !search.trim() }), [view, search, onlyPending]);
  // A family stays on the screen while it has unsaved changes, whatever the search says.
  const shown = useMemo(() => {
    const top = families.slice(0, FAMILIES_SHOWN);
    const missing = new Set([...changes.keys()].filter((id) => !top.some(({ members }) => members.some((guest) => guest.id === id))));
    return missing.size === 0 ? top : [...familiesWithMembers(view).filter(({ members }) => members.some((guest) => missing.has(guest.id))), ...top];
  }, [families, changes, view]);

  const change = (guests, rsvpStatus) => {
    setSaved(null);
    setChosen((previous) => {
      const next = new Map(previous);
      for (const guest of guests) {
        if (guest.rsvpStatus === rsvpStatus) next.delete(guest.id);
        else next.set(guest.id, rsvpStatus);
      }
      return next;
    });
  };

  const save = useAction(async () => {
    const updates = [...changes].map(([guestId, rsvpStatus]) => ({ guestId, rsvpStatus, version: view.guestById.get(guestId).version }));
    try {
      const { guests, impact } = await api.updateRsvps(eventId, updates);
      setSaved({ count: guests.length, impact });
      setChosen(new Map());
      setOwnJobId(null);
    } finally {
      // After a conflict too: the next attempt needs the versions of the backend.
      await refresh(['guests', 'summary']);
    }
  });
  const reoptimize = useAction(async () => {
    const { id } = await optimize('INCREMENTAL');
    setOwnJobId(id);
    setSaved(null);
  });

  const isBusy = save.isRunning || isOptimizing || Boolean(jobError);
  const isTooMany = changes.size > MAX_CHANGES;
  const result = job && job.id === ownJobId && !isBusy ? job : null;
  const resultId = result?.id;
  const resultSection = useRef(null);
  useEffect(() => {
    // The list above can be longer than the screen.
    if (resultId) resultSection.current.scrollIntoView({ behavior: 'smooth' });
  }, [resultId]);

  return (
    <>
      <PageHeader title="Late RSVPs" description="A family answers at the last minute? Change their RSVP, and the plan is adjusted while almost everybody keeps their table." />
      <div className="grid items-start gap-5 lg:grid-cols-[1fr_22rem]">
        <div className="min-w-0 lg:order-none">
          <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2">
            <SearchField label="Find a family or guest" value={search} onChange={setSearch} className="w-full sm:w-72" />
            <Checkbox label="Only families with an open answer" checked={onlyPending} onChange={setOnlyPending} disabled={search.trim() !== ''} />
          </div>
          {shown.length === 0 ? (
            <Card>
              <EmptyState icon={UserRoundCheck} title={search.trim() ? 'No family or guest has this name' : 'Every family has answered'}>
                {!search.trim() && 'Search for a family to change its answer.'}
              </EmptyState>
            </Card>
          ) : (
            <ul className="flex flex-col gap-3">
              {shown.map(({ key, name, members }) => (
                <FamilyRsvp key={key} name={name} members={members} changes={changes} onChange={change} view={view} disabled={isBusy} />
              ))}
            </ul>
          )}
          {families.length > FAMILIES_SHOWN && <p className="mt-3 text-sm text-ink-faint">{families.length - FAMILIES_SHOWN} more. Search for a name to find them.</p>}
        </div>
        <aside className="flex flex-col gap-4 lg:sticky lg:top-6">
          <Card title="1. Save the new answers">
            {changes.size === 0 ? (
              <p className="text-sm text-ink-soft">{saved ? `${count(saved.count, 'RSVP')} saved.` : 'Choose the new answers in the list.'}</p>
            ) : (
              <ul className="mb-4 flex max-h-56 flex-col gap-1 overflow-y-auto text-sm">
                {[...changes].map(([guestId, status]) => (
                  <li key={guestId} className="flex justify-between gap-3">
                    <span>{guestName(view.guestById.get(guestId))}</span>
                    <span className="font-medium">{RSVP_LABEL[status]}</span>
                  </li>
                ))}
              </ul>
            )}
            {saved?.impact.needsReoptimization && (
              <Alert tone="info" className="mt-3">
                {count(saved.impact.guestsToSeat.length, 'guest')} to seat, {count(saved.impact.seatsToRelease.length, 'seat')} to free.
              </Alert>
            )}
            {isTooMany && (
              <Alert tone="note" className="mb-3">
                At most {MAX_CHANGES} answers can be saved at once.
              </Alert>
            )}
            <ErrorAlert error={save.error} title={isOutdated(save.error) ? 'Somebody changed one of these guests. The list was loaded again, so check it and save once more.' : 'No RSVP was saved.'} className="mb-3" />
            {changes.size > 0 && (
              <div className="flex gap-2">
                <Button onClick={save.run} isBusy={save.isRunning} disabled={isTooMany || isOptimizing}>
                  Save {count(changes.size, 'answer')}
                </Button>
                <Button variant="quiet" disabled={isBusy} onClick={() => setChosen(new Map())}>
                  Undo
                </Button>
              </div>
            )}
          </Card>
          <ReoptimizeCard hasChanges={changes.size > 0} onStart={reoptimize.run} start={reoptimize} />
        </aside>
      </div>
      {result && (
        <section ref={resultSection} aria-label="Result" className="mt-8 scroll-mt-6 flex flex-col gap-5">
          <h2 className="font-display text-2xl">3. Review the new plan</h2>
          <JobOutcome job={result} />
          {result.resultPlanId && <PlanResult planId={result.resultPlanId} />}
        </section>
      )}
    </>
  );
}
