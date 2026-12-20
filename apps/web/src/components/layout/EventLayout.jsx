import { Armchair, CalendarHeart, History, LayoutDashboard, LoaderCircle, LogOut, Menu, Sparkles, UserRoundCheck, UsersRound, Utensils } from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useParams } from 'react-router';
import { useAuth } from '../../auth/AuthContext.jsx';
import { formatDay } from '../../lib/format.js';
import { JOB_STATUS_LABEL } from '../../lib/labels.js';
import { EventDataProvider, useEventData } from '../../state/EventData.jsx';
import { ErrorAlert, Loading } from '../ui/Feedback.jsx';
import { Brand } from './Brand.jsx';
import { OlderDataAlert } from './OlderDataAlert.jsx';

const PAGES = [
  ['', 'Overview', LayoutDashboard],
  ['guests', 'Guests', UsersRound],
  ['tables', 'Tables', Utensils],
  ['seating', 'Seating plan', Armchair],
  ['optimize', 'Optimize', Sparkles],
  ['rsvp', 'Late RSVPs', UserRoundCheck],
  ['history', 'History', History],
];

function Navigation({ onNavigate }) {
  const { eventId, data, isOptimizing, job } = useEventData();
  const { user, signOut } = useAuth();
  return (
    <div className="flex h-full flex-col gap-6 p-4 text-brand-100">
      <Link to="/events" onClick={onNavigate} className="rounded-lg px-2 py-1 text-white">
        <Brand />
      </Link>
      {data?.event && (
        <div className="rounded-xl bg-white/8 px-3 py-2.5">
          <p className="font-semibold text-white">{data.event.name}</p>
          <p className="text-[13px]">{formatDay(data.event.eventDate)}</p>
          {data.event.venueName && <p className="text-[13px]">{data.event.venueName}</p>}
        </div>
      )}
      <nav aria-label="Event">
        <ul className="flex flex-col gap-1">
          {PAGES.map(([path, label, Icon]) => (
            <li key={path}>
              <NavLink
                to={`/events/${eventId}${path && `/${path}`}`}
                end={path === ''}
                onClick={onNavigate}
                className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium hover:bg-white/8 aria-[current=page]:bg-white/14 aria-[current=page]:text-white"
              >
                <Icon aria-hidden className="size-4.5" />
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      {isOptimizing && (
        <p role="status" className="flex items-center gap-2 rounded-lg bg-gold/20 px-3 py-2 text-[13px] text-white">
          <LoaderCircle aria-hidden className="size-4 animate-spin" />
          {JOB_STATUS_LABEL[job.status]}
        </p>
      )}
      <div className="mt-auto flex flex-col gap-1 border-t border-white/12 pt-4 text-sm">
        <Link to="/events" onClick={onNavigate} className="flex items-center gap-3 rounded-lg px-3 py-2 hover:bg-white/8">
          <CalendarHeart aria-hidden className="size-4.5" /> All events
        </Link>
        <button type="button" onClick={signOut} className="flex items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-white/8">
          <LogOut aria-hidden className="size-4.5" /> Sign out
        </button>
        <p className="truncate px-3 pt-1 text-xs" title={user.email}>
          {user.email}
        </p>
      </div>
    </div>
  );
}

function Screen() {
  const { status, error, reload } = useEventData();
  if (status === 'LOADING') return <Loading label="Loading the wedding…" className="py-32" />;
  if (status === 'FAILED') return <ErrorAlert error={error} title="The event could not be loaded." onRetry={reload} />;
  return (
    <>
      <OlderDataAlert className="sticky top-16 z-20 mb-5 shadow-lg lg:top-4" />
      <Outlet />
    </>
  );
}

function Frame() {
  const [openOn, setOpenOn] = useState(null);
  const { pathname } = useLocation();
  const isOpen = openOn === pathname;
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[15.5rem_1fr]">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-4 focus:py-2">
        Skip to the content
      </a>
      <header className="sticky top-0 z-30 flex items-center justify-between bg-brand-900 px-4 py-2.5 text-white lg:hidden">
        <Brand />
        <button type="button" aria-expanded={isOpen} aria-controls="navigation" onClick={() => setOpenOn(isOpen ? null : pathname)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium hover:bg-white/10">
          <Menu aria-hidden className="size-5" /> Menu
        </button>
      </header>
      <aside id="navigation" className={`bg-brand-900 lg:sticky lg:top-0 lg:block lg:h-dvh lg:overflow-y-auto ${isOpen ? 'block' : 'hidden'}`}>
        <Navigation onNavigate={() => setOpenOn(null)} />
      </aside>
      <main id="main" className="mx-auto w-full max-w-[96rem] min-w-0 px-4 py-6 sm:px-8 sm:py-8">
        <Screen />
      </main>
    </div>
  );
}

/** The frame of all screens of one event. */
export function EventLayout() {
  const { eventId } = useParams();
  return (
    <EventDataProvider key={eventId} eventId={eventId}>
      <Frame />
    </EventDataProvider>
  );
}
