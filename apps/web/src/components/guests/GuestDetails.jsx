import { Armchair, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useApi } from '../../auth/AuthContext.jsx';
import { useAction } from '../../hooks/useAction.js';
import { guestName } from '../../lib/seating.js';
import { useEventData } from '../../state/EventData.jsx';
import { useNotify } from '../../state/Notices.jsx';
import { OlderDataAlert } from '../layout/OlderDataAlert.jsx';
import { NeedBadges, RsvpBadge, ZoneBadge } from '../ui/Badge.jsx';
import { Button, ButtonLink } from '../ui/Button.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { Alert, ErrorAlert } from '../ui/Feedback.jsx';
import { Relationships } from './Relationships.jsx';

function Seat({ guest }) {
  const { eventId, view } = useEventData();
  const seat = view.seatOf.get(guest.id);
  if (!seat) return <p className="text-sm text-ink-soft">{guest.rsvpStatus === 'CONFIRMED' ? 'No seat yet.' : 'No seat. Only confirmed guests are seated.'}</p>;
  const table = view.tableById.get(seat.tableId);
  return (
    <div className="rounded-xl bg-brand-50 p-4">
      <p className="flex flex-wrap items-center gap-2 font-semibold">
        {table?.label}, seat {seat.seatNumber} {table && <ZoneBadge zone={table.zone} />}
      </p>
      {seat.explanationSummary && <p className="mt-1 text-sm text-ink-soft">{seat.explanationSummary}</p>}
      <ButtonLink to={`/events/${eventId}/seating?guest=${guest.id}`} variant="secondary" size="sm" icon={Armchair} className="mt-3">
        Show in the plan
      </ButtonLink>
    </div>
  );
}

/** Everything about one guest. @param {{ guest: object, onClose: () => void, onEdit: () => void }} props */
export function GuestDetails({ guest, onClose, onEdit }) {
  const { eventId, view, refresh } = useEventData();
  const api = useApi();
  const notify = useNotify();
  const [isDeleting, setIsDeleting] = useState(false);
  const remove = useAction(async () => {
    try {
      await api.deleteGuest(eventId, guest.id);
      onClose();
      notify(`${guestName(guest)} was deleted.`);
    } finally {
      await refresh(['guests', 'relationships', 'summary']);
    }
  });

  return (
    <Dialog
      title={guestName(guest)}
      place="side"
      onClose={onClose}
      footer={
        <>
          <Button variant="quiet" icon={Trash2} className="mr-auto" onClick={() => setIsDeleting(true)}>
            Delete
          </Button>
          <Button variant="secondary" icon={Pencil} onClick={onEdit}>
            Edit
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-6">
        <OlderDataAlert />
        {isDeleting && (
          <Alert
            tone="bad"
            title={`Delete ${guestName(guest)}?`}
            action={
              <span className="flex gap-2">
                <Button variant="secondary" size="sm" onClick={() => setIsDeleting(false)}>
                  Keep
                </Button>
                <Button variant="danger" size="sm" onClick={remove.run} isBusy={remove.isRunning}>
                  Delete
                </Button>
              </span>
            }
          >
            This also deletes the friends and conflicts of this guest.
          </Alert>
        )}
        <ErrorAlert error={remove.error} title="The guest was not deleted." />
        <div>
          <p className="text-ink-soft">{view.familyById.get(guest.familyId)?.name ?? 'Without a family'}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <RsvpBadge status={guest.rsvpStatus} />
            <NeedBadges guest={guest} hasConflict={view.conflictsByGuest.has(guest.id)} isLocked={view.seatOf.get(guest.id)?.isLocked} />
          </div>
          {guest.dietaryNotes && <p className="mt-3 text-sm">Dietary notes: {guest.dietaryNotes}</p>}
        </div>
        <section aria-label="Seat">
          <h3 className="mb-2 text-sm font-semibold">Seat</h3>
          <Seat guest={guest} />
        </section>
        <Relationships guest={guest} />
      </div>
    </Dialog>
  );
}
