import { Accessibility, Armchair, Flame, Minus, Pencil, Plus, Trash2, Utensils, Wind } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useApi } from '../auth/AuthContext.jsx';
import { TableForm } from '../components/tables/TableForm.jsx';
import { ZoneBadge } from '../components/ui/Badge.jsx';
import { Button } from '../components/ui/Button.jsx';
import { PageHeader, StatTile } from '../components/ui/Card.jsx';
import { Dialog } from '../components/ui/Dialog.jsx';
import { EmptyState, ErrorAlert } from '../components/ui/Feedback.jsx';
import { FilterSelect, SearchField } from '../components/ui/Field.jsx';
import { Meter } from '../components/ui/Meter.jsx';
import { useAction } from '../hooks/useAction.js';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { count } from '../lib/format.js';
import { SHAPE_LABEL, ZONE_LABEL } from '../lib/labels.js';
import { useEventData } from '../state/EventData.jsx';
import { useNotify } from '../state/Notices.jsx';

const FILLED = [
  ['', 'All tables'],
  ['free', 'With free seats'],
  ['full', 'Full'],
  ['wheelchair', 'With wheelchair seats'],
];

/** Wheelchair seats of a table that nobody has. */
const freeWheelchairSeats = (table, seats) => table.wheelchairSlots - [...seats.keys()].filter((seatNumber) => seatNumber <= table.wheelchairSlots).length;

function DeleteTableDialog({ table, onClose }) {
  const { eventId, data, refresh } = useEventData();
  const api = useApi();
  const notify = useNotify();
  const guests = (data.assignments ?? []).filter((seat) => seat.tableId === table.id).length;
  const remove = useAction(async () => {
    try {
      await api.deleteTable(eventId, table.id, { force: guests > 0 });
      notify(`${table.label} was deleted.`);
      onClose();
    } finally {
      // After a refusal too: somebody may sit at the table since the page was loaded.
      await refresh(['tables', 'summary']);
    }
  });
  return (
    <Dialog
      title={`Delete ${table.label}?`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Keep the table
          </Button>
          <Button variant="danger" onClick={remove.run} isBusy={remove.isRunning}>
            Delete
          </Button>
        </>
      }
    >
      <p>{guests > 0 ? `${count(guests, 'guest')} of the active plan ${guests === 1 ? 'sits' : 'sit'} at this table. The plan will no longer be valid, so re-optimize it afterwards.` : 'Nobody sits at this table.'}</p>
      <ErrorAlert error={remove.error} title="The table was not deleted." className="mt-4" />
    </Dialog>
  );
}

export function TablesPage() {
  useDocumentTitle('Tables');
  const { eventId, data, view } = useEventData();
  const [search, setSearch] = useState('');
  const [zone, setZone] = useState('');
  const [filled, setFilled] = useState('');
  const [dialog, setDialog] = useState(null);

  const rows = view.sortedTables.map((table) => {
    const seats = view.seatsAt.get(table.id);
    return { table, taken: seats.size, free: table.capacity - seats.size, freeWheelchair: freeWheelchairSeats(table, seats) };
  });
  const shown = rows.filter(
    ({ table, free }) =>
      (!zone || table.zone === zone) &&
      (!search.trim() || table.label.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())) &&
      (!filled || { free: free > 0, full: free === 0, wheelchair: table.wheelchairSlots > 0 }[filled]),
  );
  const { tables: totals } = data.summary;

  return (
    <>
      <PageHeader title="Tables" description={`${count(totals.totalTables, 'table')} with ${count(totals.totalCapacity, 'seat')}, ${count(view.available, 'seat')} of them free.`}>
        <Button icon={Plus} onClick={() => setDialog({ kind: 'form', table: null })}>
          Add table
        </Button>
      </PageHeader>
      <dl className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Warm tables" value={totals.warmTables} hint={count(totals.warmCapacity, 'seat')} icon={Flame} tone="text-warm-600" />
        <StatTile label="Neutral tables" value={totals.neutralTables} icon={Minus} tone="text-ink-faint" />
        <StatTile label="Draughty tables" value={totals.draftProneTables} icon={Wind} tone="text-cold-600" />
        <StatTile label="Wheelchair seats" value={totals.totalWheelchairSlots} hint={`${totals.warmWheelchairSlots} at warm tables`} icon={Accessibility} tone="text-wheel-600" />
      </dl>
      <div className="mb-4 flex flex-wrap gap-2">
        <SearchField label="Find a table" value={search} onChange={setSearch} className="w-full sm:w-56" />
        <FilterSelect label="Zone" value={zone} onChange={setZone} options={[['', 'All zones'], ...Object.entries(ZONE_LABEL)]} />
        <FilterSelect label="Seats" value={filled} onChange={setFilled} options={FILLED} />
      </div>
      {shown.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface">
          <EmptyState icon={Utensils} title={data.tables.length === 0 ? 'There are no tables yet' : 'No table fits these filters'} />
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {shown.map(({ table, taken, free, freeWheelchair }) => (
            <li key={table.id} className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-semibold">{table.label}</h2>
                  <p className="text-[13px] text-ink-faint">{SHAPE_LABEL[table.shape]}</p>
                </div>
                <ZoneBadge zone={table.zone} />
              </div>
              <div>
                <p className="mb-1.5 flex justify-between text-sm">
                  <span className="tabular">
                    {taken} of {table.capacity} seats taken
                  </span>
                  <span className={`tabular font-medium ${free > 0 ? 'text-good-700' : 'text-ink-faint'}`}>{free > 0 ? `${free} free` : 'Full'}</span>
                </p>
                <Meter value={taken} max={table.capacity} label={`Seats taken at ${table.label}`} />
              </div>
              <p className="flex items-center gap-1.5 text-[13px] text-ink-soft">
                <Accessibility aria-hidden className={`size-4 ${table.wheelchairSlots > 0 ? 'text-wheel-600' : 'text-ink-faint'}`} />
                {table.wheelchairSlots > 0 ? `${count(table.wheelchairSlots, 'wheelchair seat')}, ${freeWheelchair} free` : 'No wheelchair seat'}
              </p>
              <div className="mt-auto flex items-center justify-between border-t border-line pt-2">
                <Link to={`/events/${eventId}/seating?table=${table.id}`} className="flex items-center gap-1.5 rounded text-[13px] font-medium text-brand-700 underline-offset-4 hover:underline">
                  <Armchair aria-hidden className="size-4" /> Show seats
                </Link>
                <span className="flex">
                  <button type="button" aria-label={`Edit ${table.label}`} onClick={() => setDialog({ kind: 'form', table })} className="rounded-lg p-2 text-ink-soft hover:bg-plain-50">
                    <Pencil aria-hidden className="size-4" />
                  </button>
                  <button type="button" aria-label={`Delete ${table.label}`} onClick={() => setDialog({ kind: 'delete', table })} className="rounded-lg p-2 text-ink-soft hover:bg-bad-50 hover:text-bad-600">
                    <Trash2 aria-hidden className="size-4" />
                  </button>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {dialog?.kind === 'form' && <TableForm table={dialog.table} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'delete' && <DeleteTableDialog table={dialog.table} onClose={() => setDialog(null)} />}
    </>
  );
}
