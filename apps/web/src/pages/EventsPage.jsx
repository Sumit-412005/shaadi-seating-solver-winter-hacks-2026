import { CalendarHeart, LogOut, Plus } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useApi, useAuth } from '../auth/AuthContext.jsx';
import { EventForm } from '../components/events/EventForm.jsx';
import { Brand } from '../components/layout/Brand.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Card, PageHeader } from '../components/ui/Card.jsx';
import { EmptyState, ErrorAlert, Loading } from '../components/ui/Feedback.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { useLoad } from '../hooks/useLoad.js';
import { formatDay } from '../lib/format.js';

/** The events of the planner. */
export function EventsPage() {
  useDocumentTitle('Events');
  const api = useApi();
  const navigate = useNavigate();
  const { user, signOut } = useAuth();
  const [isCreating, setIsCreating] = useState(false);
  const load = useCallback((signal) => api.listEvents({ signal }), [api]);
  const { data: events, error, isLoading, reload } = useLoad(load);
  const create = async (values) => {
    try {
      navigate(`/events/${(await api.createEvent(values)).id}`);
    } catch (problem) {
      // If only the answer got lost, the event is in the list.
      reload();
      throw problem;
    }
  };
  return (
    <div className="min-h-dvh">
      <header className="bg-brand-900 text-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-8">
          <Brand />
          <div className="flex items-center gap-3 text-sm">
            <span className="hidden text-brand-100 sm:inline">{user.email}</span>
            <button type="button" onClick={signOut} className="flex items-center gap-2 rounded-lg px-3 py-2 font-medium hover:bg-white/10">
              <LogOut aria-hidden className="size-4" /> Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-8">
        <PageHeader title="Your events" description="Each event has its own guests, tables and seating plans.">
          <Button icon={Plus} onClick={() => setIsCreating(true)}>
            New event
          </Button>
        </PageHeader>
        <ErrorAlert error={error} title="Your events could not be loaded." onRetry={reload} />
        {isLoading && <Loading />}
        {events?.length === 0 && (
          <Card>
            <EmptyState icon={CalendarHeart} title="You have no events yet" action={<Button onClick={() => setIsCreating(true)}>Create your first event</Button>} />
          </Card>
        )}
        <ul className="grid gap-4 sm:grid-cols-2">
          {events?.map((event) => (
            <li key={event.id}>
              <Link to={`/events/${event.id}`} className="flex h-full flex-col gap-1 rounded-2xl border border-line bg-surface p-5 transition-shadow hover:border-brand-600 hover:shadow-md">
                <span className="font-display text-xl">{event.name}</span>
                <span className="text-sm text-ink-soft">{formatDay(event.eventDate)}</span>
                {event.venueName && <span className="text-sm text-ink-soft">{event.venueName}</span>}
                <span className="mt-3 text-[13px] font-medium text-brand-700">{event.activePlanId ? 'Has a seating plan' : 'No seating plan yet'}</span>
              </Link>
            </li>
          ))}
        </ul>
      </main>
      {isCreating && <EventForm onSave={create} onClose={() => setIsCreating(false)} />}
    </div>
  );
}
