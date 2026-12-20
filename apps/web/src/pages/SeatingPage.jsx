import { Armchair, Download, Sparkles } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useApi } from '../auth/AuthContext.jsx';
import { FloorLegend } from '../components/floor/TableDrawing.jsx';
import { TableCard } from '../components/floor/TableCard.jsx';
import { TablePanel } from '../components/floor/TablePanel.jsx';
import { PlanBanner } from '../components/optimization/PlanBanner.jsx';
import { NeedBadges } from '../components/ui/Badge.jsx';
import { Button, ButtonLink } from '../components/ui/Button.jsx';
import { Card, PageHeader } from '../components/ui/Card.jsx';
import { EmptyState, ErrorAlert } from '../components/ui/Feedback.jsx';
import { Checkbox, FilterSelect, SearchField, SegmentedControl } from '../components/ui/Field.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { useLoad } from '../hooks/useLoad.js';
import { downloadCsv, seatingPlanCsv } from '../lib/csv.js';
import { count } from '../lib/format.js';
import { ZONE_LABEL } from '../lib/labels.js';
import { NEED, NO_FAMILY, changesByTable, compareText, filterGuests, guestName, seatsByGuest } from '../lib/seating.js';
import { useEventData } from '../state/EventData.jsx';

const HIGHLIGHTS = [
  ['', 'Highlight…'],
  [NEED.WARM, 'Needs warmth'],
  [NEED.WHEELCHAIR, 'Wheelchair'],
  [NEED.CONFLICT, 'Has a conflict'],
  [NEED.PREFERS_WARM, 'Prefers a warm table'],
];

/** Confirmed guests for whom the active plan has no seat. */
function UnseatedGuests({ guests, view }) {
  if (guests.length === 0) return null;
  return (
    <Card title={`${count(guests.length, 'confirmed guest')} without a seat`} description="Re-optimize to find seats for them." className="mb-6">
      <ul className="flex flex-wrap gap-2">
        {guests.map((guest) => (
          <li key={guest.id} className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm">
            <span className="font-medium">{guestName(guest)}</span>
            <span className="text-ink-faint">{view.familyById.get(guest.familyId)?.name}</span>
            <NeedBadges guest={guest} />
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function SeatingPage() {
  useDocumentTitle('Seating plan');
  const { eventId, data, view, plan } = useEventData();
  const api = useApi();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [familyId, setFamilyId] = useState('');
  const [need, setNeed] = useState('');
  const [zone, setZone] = useState('');
  const [show, setShow] = useState('seats');
  const [onlyChanged, setOnlyChanged] = useState(false);

  // Other screens link to a guest (`?guest=`) or a table (`?table=`).
  const markedGuestId = params.get('guest');
  const selectedTable = view.tableById.get(params.get('table') ?? view.seatOf.get(markedGuestId)?.tableId) ?? null;
  const selectTable = useCallback((tableId) => setParams(tableId ? { table: tableId } : {}, { replace: true, preventScrollReset: true }), [setParams]);

  const parentPlanId = plan?.parentPlanId ?? null;
  const planId = plan?.id;
  const planVersion = plan?.version;
  const comparison = useLoad(
    useMemo(
      () =>
        onlyChanged && parentPlanId && planVersion
          ? async (signal) => {
              const [{ details }, before] = await Promise.all([api.diffPlan(eventId, planId, { signal }), api.getPlan(eventId, parentPlanId, { signal })]);
              return { details, before: seatsByGuest(before.assignments) };
            }
          : null,
      [api, eventId, planId, planVersion, parentPlanId, onlyChanged],
    ),
  );
  const changes = useMemo(
    () => (comparison.data ? new Map(changesByTable(comparison.data.details, { after: view.seatOf, before: comparison.data.before }).map((change) => [change.tableId, change])) : null),
    [comparison.data, view],
  );

  const highlighted = useMemo(() => {
    if (!search.trim() && !familyId && !need) return null;
    return new Set(filterGuests(data.guests, view, { search, familyId, need }).map((guest) => guest.id));
  }, [data.guests, view, search, familyId, need]);
  const isHighlighted = useMemo(() => (highlighted ? (guest) => highlighted.has(guest.id) : null), [highlighted]);
  const foundSeats = highlighted ? [...highlighted].filter((id) => view.seatOf.has(id)).length : 0;

  const families = useMemo(() => [['', 'All families'], ...data.families.map(({ id, name }) => [id, name]).sort((a, b) => compareText(a[1], b[1])), [NO_FAMILY, 'Without a family']], [data.families]);
  const tables = view.sortedTables.filter((table) => (!zone || table.zone === zone) && (!onlyChanged || !changes || changes.has(table.id)));

  if (data.tables.length === 0) {
    return (
      <>
        <PageHeader title="Seating plan" />
        <Card>
          <EmptyState icon={Armchair} title="There are no tables yet" action={<ButtonLink to={`/events/${eventId}/tables`}>Add tables</ButtonLink>}>
            The plan shows every table with its seats.
          </EmptyState>
        </Card>
      </>
    );
  }
  return (
    <>
      <PageHeader
        title="Seating plan"
        description={plan ? `${count(view.seatedGuests.length, 'guest')} at ${count(data.tables.length, 'table')}, ${count(view.available, 'free seat')}. Choose a table to see who sits there and why.` : 'Nobody has a seat yet. Run the optimizer to seat all confirmed guests.'}
      >
        {plan && (
          <Button variant="secondary" icon={Download} onClick={() => downloadCsv(`seating-plan-${plan.planNumber}.csv`, seatingPlanCsv(view))}>
            Export CSV
          </Button>
        )}
        <ButtonLink to={`/events/${eventId}/optimize`} icon={Sparkles} variant={plan ? 'secondary' : 'primary'}>
          {plan ? 'Re-optimize' : 'Find seats'}
        </ButtonLink>
      </PageHeader>
      <PlanBanner className="mb-6" />
      {plan && <UnseatedGuests guests={view.unseatedGuests} view={view} />}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchField label="Find a guest or family" value={search} onChange={setSearch} className="w-full sm:w-64" />
        <FilterSelect label="Highlight a family" value={familyId} onChange={setFamilyId} options={families} className="sm:max-w-44" />
        <FilterSelect label="Highlight guests by need" value={need} onChange={setNeed} options={HIGHLIGHTS} />
        <FilterSelect label="Zone" value={zone} onChange={setZone} options={[['', 'All zones'], ...Object.entries(ZONE_LABEL)]} />
        <SegmentedControl label="Show" value={show} onChange={setShow} options={[['seats', 'Seats'], ['names', 'Names']]} />
        {parentPlanId && <Checkbox label="Only changed tables" checked={onlyChanged} onChange={setOnlyChanged} />}
      </div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <FloorLegend />
        <p role="status" className="text-sm text-ink-soft">
          {highlighted && `${count(highlighted.size, 'guest')} found, ${foundSeats} with a seat`}
          {onlyChanged && changes && `${count(changes.size, 'table')} changed since the previous plan`}
        </p>
      </div>
      <ErrorAlert error={comparison.error} title="The changes could not be loaded." onRetry={comparison.reload} className="mb-4" />

      <div className={selectedTable ? 'grid items-start gap-5 lg:grid-cols-[1fr_22rem] 2xl:grid-cols-[1fr_25rem]' : ''}>
        <div className={`grid grid-cols-2 gap-3 sm:grid-cols-3 ${selectedTable ? 'xl:grid-cols-4 2xl:grid-cols-5' : 'md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6'}`}>
          {tables.map((table) => (
            <TableCard key={table.id} table={table} view={view} isSelected={table.id === selectedTable?.id} onSelect={selectTable} showNames={show === 'names'} isHighlighted={isHighlighted} change={changes?.get(table.id)} />
          ))}
          {tables.length === 0 && <p className="col-span-full py-12 text-center text-ink-soft">No table fits these filters.</p>}
        </div>
        {selectedTable && (
          <div className="fixed inset-x-0 bottom-0 z-20 max-h-[70dvh] overflow-y-auto rounded-t-2xl shadow-2xl lg:sticky lg:top-6 lg:max-h-[calc(100dvh-3rem)] lg:rounded-2xl lg:shadow-none">
            <TablePanel key={selectedTable.id} table={selectedTable} markedGuestId={markedGuestId} onClose={() => selectTable(null)} />
          </div>
        )}
      </div>
    </>
  );
}
