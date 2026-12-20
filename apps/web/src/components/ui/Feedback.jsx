import { CircleCheck, CircleX, Info, LoaderCircle, TriangleAlert } from 'lucide-react';
import { reasonsOf } from '../../lib/errors.js';
import { withNames } from '../../lib/seating.js';
import { useEventData } from '../../state/EventData.jsx';
import { Button } from './Button.jsx';

const TONE = {
  info: { box: 'bg-brand-50 text-brand-900', icon: Info },
  good: { box: 'bg-good-50 text-good-700', icon: CircleCheck },
  note: { box: 'bg-note-50 text-note-800', icon: TriangleAlert },
  bad: { box: 'bg-bad-50 text-bad-800', icon: CircleX },
};

/** @param {{ tone?: 'info'|'good'|'note'|'bad', title?: string, action?: import('react').ReactNode, children?: import('react').ReactNode, className?: string }} props */
export function Alert({ tone = 'info', title, action, children, className = '' }) {
  const { box, icon: Icon } = TONE[tone];
  return (
    <div role={tone === 'bad' ? 'alert' : undefined} className={`flex flex-wrap items-start gap-3 rounded-xl px-4 py-3 text-sm ${box} ${className}`}>
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-48 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children}
      </div>
      {action}
    </div>
  );
}

/**
 * An error with the reasons of the backend.
 * @param {{ error: any, title?: string, onRetry?: () => void, className?: string }} props  `title` says what did not happen. It is not shown if nobody knows whether it happened.
 */
export function ErrorAlert({ error, title: givenTitle, onRetry, className }) {
  // Outside of an event, and before it is loaded, there are no names.
  const view = useEventData()?.view;
  if (!error) return null;
  const title = error.isUncertain ? 'It is not certain whether this worked.' : givenTitle;
  const reasons = reasonsOf(error);
  const named = (text) => (view ? withNames(text, view) : text);
  return (
    <Alert
      tone="bad"
      title={title ?? named(error.message)}
      className={className}
      action={
        onRetry && (
          <Button variant="secondary" size="sm" onClick={onRetry}>
            Try again
          </Button>
        )
      }
    >
      {title && <p>{named(error.message)}</p>}
      {reasons.length > 0 && (
        <ul className="mt-1 list-disc pl-4">
          {reasons.map((reason) => (
            <li key={reason}>{named(reason)}</li>
          ))}
        </ul>
      )}
      {error.requestId && error.status >= 500 && <p className="mt-1 text-xs">Request {error.requestId}</p>}
    </Alert>
  );
}

export const Loading = ({ label = 'Loading…', className = 'py-16' }) => (
  <div role="status" className={`flex items-center justify-center gap-3 text-ink-soft ${className}`}>
    <LoaderCircle aria-hidden className="size-5 animate-spin text-brand-600" />
    {label}
  </div>
);

/** @param {{ icon?: any, title: string, children?: import('react').ReactNode, action?: import('react').ReactNode }} props */
export const EmptyState = ({ icon: Icon, title, children, action }) => (
  <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
    {Icon && (
      <span className="mb-1 grid size-12 place-items-center rounded-full bg-brand-50 text-brand-700">
        <Icon aria-hidden className="size-6" />
      </span>
    )}
    <p className="font-semibold">{title}</p>
    {children && <div className="max-w-md text-sm text-ink-soft">{children}</div>}
    {action && <div className="mt-3 flex flex-wrap justify-center gap-2">{action}</div>}
  </div>
);
