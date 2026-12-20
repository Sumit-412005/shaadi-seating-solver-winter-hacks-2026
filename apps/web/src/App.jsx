import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router';
import { useAuth } from './auth/AuthContext.jsx';
import { EventLayout } from './components/layout/EventLayout.jsx';
import { ButtonLink } from './components/ui/Button.jsx';
import { EmptyState, Loading } from './components/ui/Feedback.jsx';
import { DashboardPage } from './pages/DashboardPage.jsx';
import { EventsPage } from './pages/EventsPage.jsx';
import { GuestsPage } from './pages/GuestsPage.jsx';
import { HistoryPage } from './pages/HistoryPage.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { OptimizePage } from './pages/OptimizePage.jsx';
import { PlanPage } from './pages/PlanPage.jsx';
import { RsvpPage } from './pages/RsvpPage.jsx';
import { SeatingPage } from './pages/SeatingPage.jsx';
import { TablesPage } from './pages/TablesPage.jsx';

/** Everything behind the sign-in. After signing in, the planner comes back to the same address. */
function SignedInOnly() {
  const { status } = useAuth();
  const { pathname, search } = useLocation();
  return status === 'SIGNED_IN' ? <Outlet /> : <Navigate to="/login" replace state={{ from: `${pathname}${search}` }} />;
}

const NotFound = () => (
  <EmptyState title="This page does not exist" action={<ButtonLink to="/events">Go to your events</ButtonLink>}>
    The address may be wrong.
  </EmptyState>
);

export function App() {
  const { status } = useAuth();
  if (status === 'RESTORING') return <Loading label="Opening…" className="min-h-dvh" />;
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<SignedInOnly />}>
        <Route index element={<Navigate to="/events" replace />} />
        <Route path="/events" element={<EventsPage />} />
        <Route path="/events/:eventId" element={<EventLayout />}>
          <Route index element={<DashboardPage />} />
          <Route path="guests" element={<GuestsPage />} />
          <Route path="tables" element={<TablesPage />} />
          <Route path="seating" element={<SeatingPage />} />
          <Route path="optimize" element={<OptimizePage />} />
          <Route path="rsvp" element={<RsvpPage />} />
          <Route path="history" element={<HistoryPage />} />
          <Route path="plans/:planId" element={<PlanPage />} />
          <Route path="*" element={<NotFound />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
