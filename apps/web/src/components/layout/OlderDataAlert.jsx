import { useEventData } from '../../state/EventData.jsx';
import { ErrorAlert } from '../ui/Feedback.jsx';

/** After a change that was stored, but whose new data could not be loaded. @param {{ className?: string }} props */
export function OlderDataAlert({ className }) {
  const { refreshError, refreshAgain } = useEventData();
  return <ErrorAlert error={refreshError} title="This page may show older data, because the newest could not be loaded." onRetry={refreshAgain} className={className} />;
}
