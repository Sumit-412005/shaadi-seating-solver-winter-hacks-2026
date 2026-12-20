import { ArrowRight, LogIn, LogOut, MoveRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { count, formatNumber, formatPercentDown } from '../../lib/format.js';
import { changesByTable, compareText, guestName, seatsByGuest } from '../../lib/seating.js';
import { useEventData } from '../../state/EventData.jsx';
import { Button } from '../ui/Button.jsx';
import { Card, StatTile } from '../ui/Card.jsx';
import { Meter } from '../ui/Meter.jsx';

const SHORT_LIST = 9;

const Names = ({ ids, view }) =>
  ids
    .map((id) => guestName(view.guestById.get(id)))
    .sort(compareText)
    .join(', ');

function ChangedTable({ change, view }) {
  const table = view.tableById.get(change.tableId);
  return (
    <li className="rounded-xl border border-line p-3 text-sm">
      <p className="font-semibold">{table?.label ?? 'Deleted table'}</p>
      {change.arriving.length > 0 && (
        <p className="mt-1 flex gap-1.5 text-good-700">
          <LogIn aria-label="Arriving" className="mt-0.5 size-4 shrink-0" />
          <Names ids={change.arriving} view={view} />
        </p>
      )}
      {change.leaving.length > 0 && (
        <p className="mt-1 flex gap-1.5 text-bad-800">
          <LogOut aria-label="Leaving" className="mt-0.5 size-4 shrink-0" />
          <Names ids={change.leaving} view={view} />
        </p>
      )}
      {change.reseated.length > 0 && (
        <p className="mt-1 flex gap-1.5 text-ink-soft">
          <MoveRight aria-label="Another seat at this table" className="mt-0.5 size-4 shrink-0" />
          <Names ids={change.reseated} view={view} />
        </p>
      )}
    </li>
  );
}

/**
 * What a new plan changes compared with the plan it was made from. The numbers are the plan comparison of
 * the backend (`PlanDiff`).
 * @param {{ diff: object, assignments: Array<object>, baselineAssignments: Array<object> }} props
 */
export function PlanChanges({ diff, assignments, baselineAssignments }) {
  const { view } = useEventData();
  const [showAll, setShowAll] = useState(false);
  const { summary, details } = diff;
  const stayed = summary.unchanged + summary.reseated;
  const inBoth = stayed + summary.moved;
  const seats = useMemo(() => ({ after: seatsByGuest(assignments), before: seatsByGuest(baselineAssignments) }), [assignments, baselineAssignments]);
  const tables = useMemo(
    () => changesByTable(details, seats).sort((a, b) => compareText(view.tableById.get(a.tableId)?.label ?? '', view.tableById.get(b.tableId)?.label ?? '')),
    [details, seats, view],
  );
  const labelOf = (tableId) => view.tableById.get(tableId)?.label ?? 'Deleted table';

  return (
    <Card title="What changed" description="Compared with the previous plan, guest by guest.">
      <div className="mb-5">
        <p className="mb-2 text-sm">
          <span className="tabular text-2xl font-semibold text-brand-700">{inBoth === 0 ? '–' : formatPercentDown(1 - summary.churnRate)}</span> of the guests in both plans keep their table ({formatNumber(stayed)} of {formatNumber(inBoth)}).
        </p>
        <Meter value={stayed} max={inBoth} label="Guests who keep their table" />
      </div>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatTile label="Same seat" value={formatNumber(summary.unchanged)} />
        <StatTile label="Same table, other seat" value={formatNumber(summary.reseated)} />
        <StatTile label="Other table" value={formatNumber(summary.moved)} />
        <StatTile label="New in the plan" value={formatNumber(summary.added)} />
        <StatTile label="Left the plan" value={formatNumber(summary.removed)} />
      </dl>
      {summary.unlockedDueToInvalidity.length > 0 && (
        <p className="mt-4 text-sm text-note-800">
          {count(summary.unlockedDueToInvalidity.length, 'locked seat')} could not be kept: <Names ids={summary.unlockedDueToInvalidity} view={view} />.
        </p>
      )}
      {details.moved.length > 0 && (
        <section aria-label="Guests who move to another table" className="mt-5">
          <h3 className="mb-2 text-sm font-semibold">{count(details.moved.length, 'guest')} at another table</h3>
          <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            {details.moved.slice(0, showAll ? undefined : SHORT_LIST - 1).map((move) => (
              <li key={move.guestId} className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium">{guestName(view.guestById.get(move.guestId))}</span>
                <span className="inline-flex items-center gap-1.5 text-ink-soft">
                  {labelOf(move.fromTableId)} <ArrowRight aria-label="to" className="size-3.5" /> {labelOf(move.toTableId)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {tables.length > 0 && (
        <section aria-label="Changed tables" className="mt-5">
          <h3 className="mb-2 text-sm font-semibold">
            {count(tables.length, 'changed table')}, {count(Math.max(0, view.sortedTables.length - tables.length), 'table')} untouched
          </h3>
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {tables.slice(0, showAll ? undefined : SHORT_LIST).map((change) => (
              <ChangedTable key={change.tableId} change={change} view={view} />
            ))}
          </ul>
        </section>
      )}
      {(tables.length > SHORT_LIST || details.moved.length > SHORT_LIST - 1) && (
        <Button variant="quiet" size="sm" className="mt-3" onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Show fewer' : 'Show all changes'}
        </Button>
      )}
    </Card>
  );
}
