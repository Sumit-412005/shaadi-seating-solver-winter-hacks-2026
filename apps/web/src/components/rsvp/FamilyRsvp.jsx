import { guestName } from '../../lib/seating.js';
import { RSVP_LABEL } from '../../lib/labels.js';
import { NeedBadges } from '../ui/Badge.jsx';
import { Button } from '../ui/Button.jsx';
import { SegmentedControl } from '../ui/Field.jsx';

const OPTIONS = Object.entries(RSVP_LABEL);

/**
 * The RSVPs of one family. Changes are only collected here; the page sends them together.
 * @param {{ name: string, members: Array<object>, changes: Map<string, string>, onChange: (guests: Array<object>, rsvpStatus: string) => void, view: import('../../lib/seating.js').SeatingView, disabled: boolean }} props
 */
export function FamilyRsvp({ name, members, changes, onChange, view, disabled }) {
  return (
    <li className="rounded-2xl border border-line bg-surface">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="font-semibold">{name}</h2>
        {members.length > 1 && (
          <span className="flex gap-1">
            <Button variant="quiet" size="sm" disabled={disabled} onClick={() => onChange(members, 'CONFIRMED')} aria-label={`${name}: everybody is coming`}>
              All coming
            </Button>
            <Button variant="quiet" size="sm" disabled={disabled} onClick={() => onChange(members, 'DECLINED')} aria-label={`${name}: nobody is coming`}>
              Nobody
            </Button>
          </span>
        )}
      </header>
      <ul className="divide-y divide-line">
        {members.map((guest) => {
          const seat = view.seatOf.get(guest.id);
          return (
            <li key={guest.id} className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5 ${changes.has(guest.id) ? 'bg-gold/15' : ''}`}>
              <div className="min-w-40 flex-1">
                <p className="text-sm font-medium">{guestName(guest)}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-1 text-[13px] text-ink-faint">
                  {seat ? `${view.tableById.get(seat.tableId)?.label}, seat ${seat.seatNumber}` : 'No seat'}
                  <NeedBadges guest={guest} />
                </p>
              </div>
              <SegmentedControl label={`RSVP of ${guestName(guest)}`} size="sm" options={OPTIONS} value={changes.get(guest.id) ?? guest.rsvpStatus} onChange={(status) => onChange([guest], status)} disabled={disabled} />
            </li>
          );
        })}
      </ul>
    </li>
  );
}
