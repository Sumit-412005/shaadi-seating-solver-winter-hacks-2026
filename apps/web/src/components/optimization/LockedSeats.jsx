import { count } from '../../lib/format.js';

/**
 * The checks leave out the locked seats, so their numbers are smaller than the numbers of the event. Locks can
 * also be the reason that there is no plan. This says nothing about the present, because seats can be unlocked later.
 * @param {{ report: object|null, hasNumbers?: boolean, isWithoutPlan: boolean }} props
 */
export function LockedSeats({ report, hasNumbers = true, isWithoutPlan }) {
  const locked = report?.stats?.lockedCount ?? 0;
  if (locked === 0) return null;
  return (
    <p className="mt-2 text-sm">
      {hasNumbers && `The numbers leave out ${count(locked, 'locked seat')} and ${locked === 1 ? 'its guest' : 'their guests'}. `}
      {isWithoutPlan && 'A plan may be possible if you unlock some seats.'}
    </p>
  );
}
