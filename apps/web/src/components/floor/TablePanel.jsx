import { Accessibility, ArrowLeftRight, Lock, LockOpen, X } from 'lucide-react';
import { useState } from 'react';
import { useApi } from '../../auth/AuthContext.jsx';
import { useAction } from '../../hooks/useAction.js';
import { count } from '../../lib/format.js';
import { SHAPE_LABEL } from '../../lib/labels.js';
import { guestName, seatsOfTable } from '../../lib/seating.js';
import { useEventData } from '../../state/EventData.jsx';
import { useNotify } from '../../state/Notices.jsx';
import { Badge, NeedBadges, ZoneBadge } from '../ui/Badge.jsx';
import { Button } from '../ui/Button.jsx';
import { ErrorAlert } from '../ui/Feedback.jsx';
import { MoveGuestDialog } from './MoveGuestDialog.jsx';

/** Guests at other tables who must not sit next to this one, so that the planner sees why they are apart. */
function Conflicts({ guestId, view }) {
  const others = [...(view.conflictsByGuest.get(guestId) ?? [])].map((id) => view.guestById.get(id));
  if (others.length === 0) return null;
  return (
    <p className="text-[13px] text-bad-800">
      Must not sit with{' '}
      {others
        .map((other) => {
          const seat = other && view.seatOf.get(other.id);
          return `${guestName(other)}${seat ? ` (${view.tableById.get(seat.tableId)?.label})` : ''}`;
        })
        .join(', ')}
    </p>
  );
}

function SeatRow({ slot, view, isMarked, onMove, onLock, isBusy }) {
  const { seatNumber, slotType, seat, guest } = slot;
  return (
    <li className={`flex gap-3 rounded-xl px-2 py-2.5 ${isMarked ? 'bg-gold/20' : ''}`}>
      <span className="tabular grid size-7 shrink-0 place-items-center rounded-full bg-plain-50 text-[13px] font-semibold">{seatNumber}</span>
      <div className="min-w-0 flex-1">
        {seat ? (
          <>
            <p className="font-medium">{guestName(guest)}</p>
            <p className="text-[13px] text-ink-faint">{view.familyById.get(guest?.familyId)?.name ?? 'Without a family'}</p>
            <div className="mt-1 flex flex-wrap gap-1">
              {guest && <NeedBadges guest={guest} isLocked={seat.isLocked} />}
              {guest?.rsvpStatus !== 'CONFIRMED' && <Badge tone="bg-bad-50 text-bad-800">No longer coming</Badge>}
            </div>
            {seat.explanationSummary && <p className="mt-1.5 text-[13px] text-ink-soft">{seat.explanationSummary}</p>}
            <Conflicts guestId={seat.guestId} view={view} />
            {guest && (
              <div className="mt-1.5 -ml-3 flex">
                <Button variant="quiet" size="sm" icon={ArrowLeftRight} disabled={isBusy || seat.isLocked} title={seat.isLocked ? 'Unlock the seat first' : undefined} onClick={() => onMove(guest)} aria-label={`Move ${guestName(guest)}`}>
                  Move
                </Button>
                <Button variant="quiet" size="sm" icon={seat.isLocked ? LockOpen : Lock} disabled={isBusy} onClick={() => onLock(seat)} aria-label={`${seat.isLocked ? 'Unlock' : 'Lock'} the seat of ${guestName(guest)}`}>
                  {seat.isLocked ? 'Unlock' : 'Lock'}
                </Button>
              </div>
            )}
          </>
        ) : (
          <p className="flex items-center gap-1.5 pt-1 text-sm text-ink-faint">
            {slotType === 'WHEELCHAIR' && <Accessibility aria-hidden className="size-4 text-wheel-600" />}
            {slotType === 'WHEELCHAIR' ? 'Free wheelchair seat' : 'Free'}
          </p>
        )}
      </div>
    </li>
  );
}

/** Everybody at one table, why they sit there, and the changes by hand. @param {{ table: object, markedGuestId?: string|null, onClose: () => void }} props */
export function TablePanel({ table, markedGuestId = null, onClose }) {
  const { eventId, view, plan, refresh } = useEventData();
  const api = useApi();
  const notify = useNotify();
  const [moving, setMoving] = useState(null);
  const seats = seatsOfTable(table, view);
  const taken = seats.filter(({ seat }) => seat).length;

  const lock = useAction(async (seat) => {
    await api.adjustPlan(eventId, plan.id, { type: 'TOGGLE_LOCK', guestId: seat.guestId, isLocked: !seat.isLocked, planVersion: plan.version }).finally(() => refresh(['summary']));
    notify(seat.isLocked ? 'The seat is unlocked.' : 'The seat is locked. Re-optimization keeps this guest here.');
  });

  return (
    <section aria-label={table.label} className="rounded-2xl border border-line bg-surface">
      <header className="flex items-start justify-between gap-3 border-b border-line p-4">
        <div>
          <h2 className="text-lg font-semibold">{table.label}</h2>
          <p className="text-sm text-ink-soft">
            {taken} of {count(table.capacity, 'seat')} taken · {SHAPE_LABEL[table.shape]}
          </p>
          <div className="mt-2 flex flex-wrap gap-1">
            <ZoneBadge zone={table.zone} />
            {table.wheelchairSlots > 0 && (
              <Badge icon={Accessibility} tone="bg-wheel-50 text-wheel-800">
                {count(table.wheelchairSlots, 'wheelchair seat')}
              </Badge>
            )}
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close the table" className="rounded-lg p-1.5 text-ink-soft hover:bg-plain-50">
          <X aria-hidden className="size-5" />
        </button>
      </header>
      <ErrorAlert error={lock.error} title="The lock was not changed." className="m-3" />
      <ol className="flex flex-col gap-0.5 p-2">
        {seats.map((slot) => (
          <SeatRow key={slot.seatNumber} slot={slot} view={view} isMarked={slot.seat !== null && slot.seat.guestId === markedGuestId} onMove={setMoving} onLock={lock.run} isBusy={lock.isRunning} />
        ))}
      </ol>
      {moving && <MoveGuestDialog guest={moving} onClose={() => setMoving(null)} />}
    </section>
  );
}
