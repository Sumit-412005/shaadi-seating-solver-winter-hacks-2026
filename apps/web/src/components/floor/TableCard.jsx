import { Accessibility } from 'lucide-react';
import { familiesAtTable, guestName, seatsOfTable } from '../../lib/seating.js';
import { Badge, ZoneBadge } from '../ui/Badge.jsx';
import { TableDrawing } from './TableDrawing.jsx';

/** The guests of a table by name, with their family. */
function Names({ table, view, isHighlighted }) {
  const groups = familiesAtTable(table, view);
  if (groups.length === 0) return <p className="py-6 text-center text-sm text-ink-faint">No guests</p>;
  return (
    <ul className="flex flex-col gap-2 text-left text-[13px]">
      {groups.map(({ family, guests }) => (
        <li key={family?.id ?? 'none'}>
          <span className="flex items-center gap-1.5 font-semibold">
            {/* The color is data of the family, so it cannot be a class. */}
            <span aria-hidden className="size-2 rounded-full bg-line-strong" style={family?.colorTag ? { backgroundColor: family.colorTag } : undefined} />
            {family?.name ?? 'Without a family'}
          </span>
          <span className="block pl-3.5 text-ink-soft">
            {guests.map(({ guest }, i) => (
              <span key={guest.id} className={isHighlighted?.(guest) ? 'rounded bg-gold/35 text-ink' : undefined}>
                {guestName(guest)}
                {i < guests.length - 1 && ', '}
              </span>
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * @param {{ table: object, view: import('../../lib/seating.js').SeatingView, isSelected: boolean, onSelect: (tableId: string) => void, showNames: boolean, isHighlighted: ((guest: object) => boolean)|null, change?: object|null }} props
 *   `change`: what the latest re-optimization changed here.
 */
export function TableCard({ table, view, isSelected, onSelect, showNames, isHighlighted, change = null }) {
  const seats = seatsOfTable(table, view);
  const free = seats.filter(({ seat }) => !seat).length;
  return (
    <button
      type="button"
      aria-pressed={isSelected}
      onClick={() => onSelect(table.id)}
      className={`flex flex-col rounded-2xl border bg-surface p-3 text-left transition-shadow hover:shadow-md ${isSelected ? 'border-brand-600 ring-2 ring-brand-600' : 'border-line'}`}
    >
      <span className="flex items-start justify-between gap-2">
        <span className="font-semibold">{table.label}</span>
        <ZoneBadge zone={table.zone} />
      </span>
      {showNames ? (
        <span className="mt-2 block flex-1">
          <Names table={table} view={view} isHighlighted={isHighlighted} />
        </span>
      ) : (
        <TableDrawing table={table} seats={seats} isHighlighted={isHighlighted} className="mx-auto my-1 w-full max-w-52" />
      )}
      <span className="mt-2 flex flex-wrap items-center gap-1.5 text-[13px] text-ink-soft">
        <span className="tabular">{free === 0 ? 'Full' : `${free} free`}</span>
        {table.wheelchairSlots > 0 && (
          <Badge icon={Accessibility} tone="bg-wheel-50 text-wheel-800">
            {table.wheelchairSlots} wheelchair {table.wheelchairSlots === 1 ? 'seat' : 'seats'}
          </Badge>
        )}
        {change && <Badge tone="bg-note-50 text-note-800">{[change.arriving.length > 0 && `+${change.arriving.length}`, change.leaving.length > 0 && `−${change.leaving.length}`, change.reseated.length > 0 && `${change.reseated.length} reseated`].filter(Boolean).join(' · ')}</Badge>}
      </span>
    </button>
  );
}
