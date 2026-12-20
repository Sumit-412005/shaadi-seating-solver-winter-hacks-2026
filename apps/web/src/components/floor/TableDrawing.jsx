import { Accessibility, Lock } from 'lucide-react';
import { memo } from 'react';
import { seatPositions, seatRadius } from '../../lib/floor.js';
import { initialsOf } from '../../lib/seating.js';

const LOOK = {
  free: 'fill-surface stroke-line-strong [stroke-dasharray:2_2]',
  freeWheelchair: 'fill-wheel-50 stroke-wheel-600 [stroke-dasharray:2_2]',
  taken: 'fill-brand-600 stroke-brand-600',
  warm: 'fill-warm-600 stroke-warm-600',
  wheelchair: 'fill-wheel-600 stroke-wheel-600',
  both: 'fill-wheel-600 stroke-warm-600 [stroke-width:2.5]',
  release: 'fill-bad-50 stroke-bad-600 [stroke-dasharray:2_1.5]',
};

/** @returns {keyof typeof LOOK} */
function lookOf({ seat, guest, slotType }) {
  if (!seat) return slotType === 'WHEELCHAIR' ? 'freeWheelchair' : 'free';
  if (guest?.rsvpStatus !== 'CONFIRMED') return 'release';
  if (guest.requiresWheelchair) return guest.requiresWarmSeating ? 'both' : 'wheelchair';
  return guest.requiresWarmSeating ? 'warm' : 'taken';
}

const TABLE = { WARM: 'fill-warm-50 stroke-warm-600', NEUTRAL: 'fill-plain-50 stroke-line-strong', DRAFT_PRONE: 'fill-cold-50 stroke-cold-600' };

/**
 * A table from above with all its seats. The names are in the list next to it, so that the drawing needs
 * only one description for screen readers.
 * @param {{ table: object, seats: Array<object>, isHighlighted?: ((guest: object) => boolean)|null, className?: string }} props
 *   `seats` from `seatsOfTable`. With `isHighlighted`, all other seats fade.
 */
export const TableDrawing = memo(function TableDrawing({ table, seats, isHighlighted = null, className = '' }) {
  const taken = seats.filter(({ seat }) => seat).length;
  const positions = seatPositions(table.shape, table.capacity);
  const r = seatRadius(table.capacity);
  return (
    <svg viewBox="0 0 100 100" role="img" aria-label={`${table.label}: ${taken} of ${table.capacity} seats taken`} className={className}>
      {table.shape === 'ROUND' ? (
        <circle cx="50" cy="50" r="27" strokeWidth="1" className={TABLE[table.zone]} />
      ) : (
        <rect x="20" y="34" width="60" height="32" rx={table.shape === 'HEAD' ? 12 : 4} strokeWidth="1" className={TABLE[table.zone]} />
      )}
      <text x="50" y="50" textAnchor="middle" dominantBaseline="central" className="tabular fill-ink text-[12px] font-semibold">
        {taken}/{table.capacity}
      </text>
      {seats.map((slot, i) => {
        const { x, y } = positions[i];
        const { seatNumber, seat, guest, slotType } = slot;
        const isFaded = isHighlighted !== null && !(guest && isHighlighted(guest));
        return (
          <g key={seatNumber} opacity={isFaded ? 0.22 : 1}>
            {isHighlighted !== null && !isFaded && <circle cx={x} cy={y} r={r + 1.9} className="fill-none stroke-gold" strokeWidth="1.8" />}
            <circle cx={x} cy={y} r={r} strokeWidth="1" className={LOOK[lookOf(slot)]} />
            {seat ? (
              <text x={x} y={y} textAnchor="middle" dominantBaseline="central" fontSize={r * 0.92} className={guest?.rsvpStatus === 'CONFIRMED' ? 'fill-white font-semibold' : 'fill-bad-800 font-semibold'}>
                {initialsOf(guest)}
              </text>
            ) : (
              slotType === 'WHEELCHAIR' && <Accessibility x={x - r * 0.65} y={y - r * 0.65} width={r * 1.3} height={r * 1.3} className="text-wheel-600" />
            )}
            {seat?.isLocked && (
              <>
                <circle cx={x + r * 0.8} cy={y - r * 0.8} r={r * 0.52} className="fill-ink" />
                <Lock x={x + r * 0.46} y={y - r * 1.14} width={r * 0.68} height={r * 0.68} strokeWidth="3" className="text-white" />
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
});

const LEGEND = [
  ['taken', 'Guest'],
  ['warm', 'Needs warmth'],
  ['wheelchair', 'Wheelchair'],
  ['both', 'Wheelchair and warmth'],
  ['free', 'Free seat'],
  ['freeWheelchair', 'Free wheelchair seat'],
  ['release', 'No longer coming'],
];

export const FloorLegend = () => (
  <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-[13px] text-ink-soft" aria-label="Legend">
    {LEGEND.map(([look, text]) => (
      <li key={look} className="flex items-center gap-1.5">
        <svg viewBox="0 0 12 12" aria-hidden className="size-3.5">
          <circle cx="6" cy="6" r="4.6" strokeWidth="1" className={LOOK[look]} />
        </svg>
        {text}
      </li>
    ))}
    <li className="flex items-center gap-1.5">
      <Lock aria-hidden className="size-3.5" /> Locked seat
    </li>
  </ul>
);
