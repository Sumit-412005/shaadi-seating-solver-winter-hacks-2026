import { useParams } from 'react-router';
import { PlanResult } from '../components/optimization/PlanResult.jsx';
import { ButtonLink } from '../components/ui/Button.jsx';
import { PageHeader } from '../components/ui/Card.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';

/** One plan of the history. */
export function PlanPage() {
  useDocumentTitle('Plan');
  const { eventId, planId } = useParams();
  return (
    <>
      <PageHeader title="Plan details">
        <ButtonLink to={`/events/${eventId}/history`} variant="secondary">
          All plans
        </ButtonLink>
      </PageHeader>
      <PlanResult planId={planId} />
    </>
  );
}
