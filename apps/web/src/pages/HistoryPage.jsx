import { ArrowLeftRight, CircleCheck, FileUp, Lock, Sparkles, UserRoundCheck } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Link } from 'react-router';
import { useApi } from '../auth/AuthContext.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Card, PageHeader } from '../components/ui/Card.jsx';
import { ErrorAlert, Loading } from '../components/ui/Feedback.jsx';
import { useAction } from '../hooks/useAction.js';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { useLoad } from '../hooks/useLoad.js';
import { count, formatTime } from '../lib/format.js';
import { HISTORY_LABEL, MODE_LABEL, PLAN_STATUS_LABEL } from '../lib/labels.js';
import { guestName } from '../lib/seating.js';
import { useEventData } from '../state/EventData.jsx';

const ICON = {
  PLAN_GENERATED: Sparkles,
  PLAN_REOPTIMIZED: Sparkles,
  PLAN_ACTIVATED: CircleCheck,
  MANUAL_MOVE: ArrowLeftRight,
  MANUAL_SWAP: ArrowLeftRight,
  SEAT_LOCK_TOGGLED: Lock,
  RSVP_UPDATED: UserRoundCheck,
  DATA_IMPORTED: FileUp,
};

const MAX_NAMES = 6;

/** Who was affected. The history stores only IDs, so a deleted guest has no name any more. */
function affectedGuests({ action, details }, view) {
  if (!['MANUAL_MOVE', 'MANUAL_SWAP', 'SEAT_LOCK_TOGGLED', 'RSVP_UPDATED'].includes(action) || !Array.isArray(details?.changes)) return null;
  const names = details.changes.map(({ guestId }) => guestName(view.guestById.get(guestId)));
  return names.length > MAX_NAMES ? `${names.slice(0, MAX_NAMES).join(', ')} and ${names.length - MAX_NAMES} more` : names.join(', ');
}

/** A list that the backend returns in pages, with a button for the next page. */
function usePages(loadPage) {
  const first = useLoad(loadPage);
  const [more, setMore] = useState({ first: null, pages: [] });
  const pages = first.data ? [first.data, ...(more.first === first.data ? more.pages : [])] : [];
  const cursor = pages.at(-1)?.nextCursor ?? null;
  const next = useAction(async () => {
    const page = await loadPage(undefined, cursor);
    setMore({ first: first.data, pages: [...pages.slice(1), page] });
  });
  return { pages, error: first.error ?? next.error, reload: first.reload, isLoading: first.isLoading && !first.data, hasMore: cursor !== null, loadMore: next.run, isLoadingMore: next.isRunning };
}

function Plans() {
  const { eventId, plan: activePlan } = useEventData();
  const api = useApi();
  const activePlanId = activePlan?.id;
  // A new active plan changes the status of two plans in the list.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback((signal, cursor) => api.listPlans(eventId, { signal, cursor }), [api, eventId, activePlanId]);
  const list = usePages(load);
  const plans = list.pages.flatMap((page) => page.plans);
  return (
    <Card title="Plans">
      <ErrorAlert error={list.error} onRetry={list.reload} />
      {list.isLoading && <Loading className="py-6" />}
      {!list.isLoading && plans.length === 0 && !list.error && <p className="text-sm text-ink-soft">No plan was computed yet.</p>}
      <ul className="divide-y divide-line">
        {plans.map((plan) => (
          <li key={plan.id}>
            <Link to={`/events/${eventId}/plans/${plan.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-3 text-sm hover:bg-brand-50">
              <span>
                <span className="font-semibold">Plan {plan.planNumber}</span> <span className="text-ink-soft">· {MODE_LABEL[plan.sourceMode]}</span>
                <span className="block text-[13px] text-ink-faint">
                  {formatTime(plan.createdAt)} · {count(plan.expectedAssignmentCount, 'guest')} · {plan.scoreBreakdown.total.toFixed(1)} points
                  {plan.diffSummary && ` · ${count(plan.diffSummary.moved, 'guest')} moved`}
                </span>
              </span>
              <Badge tone={plan.status === 'ACTIVE' ? 'bg-good-50 text-good-700' : undefined}>{PLAN_STATUS_LABEL[plan.status]}</Badge>
            </Link>
          </li>
        ))}
      </ul>
      {list.hasMore && (
        <Button variant="quiet" size="sm" onClick={list.loadMore} isBusy={list.isLoadingMore}>
          Show earlier plans
        </Button>
      )}
    </Card>
  );
}

function Timeline() {
  const { eventId, view } = useEventData();
  const api = useApi();
  const load = useCallback((signal, cursor) => api.listHistory(eventId, { signal, cursor }), [api, eventId]);
  const list = usePages(load);
  const entries = list.pages.flatMap((page) => page.entries);
  return (
    <Card title="Changes">
      <ErrorAlert error={list.error} onRetry={list.reload} />
      {list.isLoading && <Loading className="py-6" />}
      {!list.isLoading && entries.length === 0 && !list.error && <p className="text-sm text-ink-soft">Nothing has happened yet.</p>}
      <ol className="flex flex-col gap-4">
        {entries.map((entry) => {
          const Icon = ICON[entry.action] ?? CircleCheck;
          const names = affectedGuests(entry, view);
          return (
            <li key={entry.id} className="flex gap-3 text-sm">
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-700">
                <Icon aria-hidden className="size-4" />
              </span>
              <div className="min-w-0">
                <p className="font-semibold">{HISTORY_LABEL[entry.action] ?? entry.action}</p>
                <p className="text-ink-soft">{entry.summary}</p>
                {names && <p className="text-ink-soft">{names}</p>}
                <p className="text-[13px] text-ink-faint">
                  {formatTime(entry.createdAt)} · {entry.actorId === 'SYSTEM_OPTIMIZER' ? 'by the optimizer' : 'by the planner'}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
      {list.hasMore && (
        <Button variant="quiet" size="sm" className="mt-3" onClick={list.loadMore} isBusy={list.isLoadingMore}>
          Show earlier changes
        </Button>
      )}
    </Card>
  );
}

export function HistoryPage() {
  useDocumentTitle('History');
  return (
    <>
      <PageHeader title="History" description="Every plan and every change. Open a plan to see its result or to go back to it." />
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <Plans />
        <Timeline />
      </div>
    </>
  );
}
