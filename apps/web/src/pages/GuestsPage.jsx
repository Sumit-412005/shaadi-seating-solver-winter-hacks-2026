import { Pencil, UserPlus, UsersRound } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { FamilyForm } from '../components/guests/FamilyForm.jsx';
import { GuestDetails } from '../components/guests/GuestDetails.jsx';
import { GuestForm } from '../components/guests/GuestForm.jsx';
import { NeedBadges, RsvpBadge } from '../components/ui/Badge.jsx';
import { Button } from '../components/ui/Button.jsx';
import { PageHeader } from '../components/ui/Card.jsx';
import { EmptyState } from '../components/ui/Feedback.jsx';
import { FilterSelect, SearchField } from '../components/ui/Field.jsx';
import { Pagination } from '../components/ui/Pagination.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { formatNumber } from '../lib/format.js';
import { RSVP_LABEL } from '../lib/labels.js';
import { NEED, NO_FAMILY, SEATED, compareText, filterGuests, guestName } from '../lib/seating.js';
import { useEventData } from '../state/EventData.jsx';

const PAGE_SIZE = 25;
const NEEDS = [
  ['', 'All needs'],
  [NEED.WHEELCHAIR, 'Wheelchair'],
  [NEED.WARM, 'Needs warmth'],
  [NEED.PREFERS_WARM, 'Prefers a warm table'],
  [NEED.CONFLICT, 'Has a conflict'],
];
const SORTS = [
  ['name', 'Sort by name'],
  ['family', 'Sort by family'],
  ['table', 'Sort by table'],
];

function GuestRow({ guest, view, onOpen }) {
  const seat = view.seatOf.get(guest.id);
  const friends = view.friendsByGuest.get(guest.id)?.size ?? 0;
  return (
    <tr className="border-t border-line hover:bg-brand-50/60">
      <td className="px-4 py-2.5">
        <button type="button" onClick={() => onOpen(guest.id)} className="text-left font-medium underline-offset-4 hover:underline">
          {guestName(guest)}
        </button>
        <span className="block text-[13px] text-ink-faint">{view.familyById.get(guest.familyId)?.name ?? 'Without a family'}</span>
      </td>
      <td className="px-4 py-2.5">
        <RsvpBadge status={guest.rsvpStatus} />
      </td>
      <td className="px-4 py-2.5">
        <span className="flex flex-wrap gap-1">
          <NeedBadges guest={guest} hasConflict={view.conflictsByGuest.has(guest.id)} isLocked={seat?.isLocked} />
          {friends > 0 && <span className="px-1 py-0.5 text-xs text-ink-faint">{friends === 1 ? '1 friend' : `${friends} friends`}</span>}
        </span>
      </td>
      <td className="tabular px-4 py-2.5 whitespace-nowrap">
        {seat ? (
          <>
            {view.tableById.get(seat.tableId)?.label}
            <span className="text-ink-faint"> · seat {seat.seatNumber}</span>
          </>
        ) : (
          <span className="text-ink-faint">{guest.rsvpStatus === 'CONFIRMED' ? 'No seat yet' : '–'}</span>
        )}
      </td>
    </tr>
  );
}

export function GuestsPage() {
  useDocumentTitle('Guests');
  const { data, view } = useEventData();
  // The filters are in the address, so that other screens can link to a part of the list.
  const [params, setParams] = useSearchParams();
  const [openGuestId, setOpenGuestId] = useState(null);
  const [form, setForm] = useState(null);
  const [isEditingFamily, setIsEditingFamily] = useState(false);
  const filters = Object.fromEntries(params);
  const setFilter = (name) => (value) => {
    const next = { ...filters, [name]: value };
    if (name !== 'page') delete next.page;
    setParams(Object.fromEntries(Object.entries(next).filter(([, v]) => v !== '')), { replace: true });
  };

  const { search, rsvp, familyId, need, seated, sort } = filters;
  const found = useMemo(() => filterGuests(data.guests, view, { search, rsvp, familyId, need, seated, sort }), [data.guests, view, search, rsvp, familyId, need, seated, sort]);
  const page = Math.min(Math.max(1, Number(filters.page) || 1), Math.max(1, Math.ceil(found.length / PAGE_SIZE)));
  const families = useMemo(() => [['', 'All families'], ...data.families.map(({ id, name }) => [id, name]).sort((a, b) => compareText(a[1], b[1])), [NO_FAMILY, 'Without a family']], [data.families]);
  const { guests: totals } = data.summary;
  const openGuest = view.guestById.get(openGuestId);
  const family = view.familyById.get(familyId);

  return (
    <>
      <PageHeader title="Guests" description={`${formatNumber(totals.confirmedCount)} confirmed, ${formatNumber(totals.pendingCount)} pending and ${formatNumber(totals.declinedCount)} declined, in ${formatNumber(data.families.length)} families.`}>
        <Button icon={UserPlus} onClick={() => setForm({ guest: null })}>
          Add guest
        </Button>
      </PageHeader>
      <div className="mb-4 flex flex-wrap gap-2">
        <SearchField label="Search by name or family" value={search ?? ''} onChange={setFilter('search')} className="w-full sm:w-72" />
        <FilterSelect label="RSVP" value={rsvp ?? ''} onChange={setFilter('rsvp')} options={[['', 'All RSVPs'], ...Object.entries(RSVP_LABEL)]} />
        <FilterSelect label="Family" value={familyId ?? ''} onChange={setFilter('familyId')} options={families} className="sm:max-w-48" />
        {family && (
          <Button variant="secondary" icon={Pencil} onClick={() => setIsEditingFamily(true)}>
            Edit family
          </Button>
        )}
        <FilterSelect label="Needs" value={need ?? ''} onChange={setFilter('need')} options={NEEDS} />
        <FilterSelect label="Seat" value={seated ?? ''} onChange={setFilter('seated')} options={[['', 'With and without seat'], [SEATED.YES, 'With a seat'], [SEATED.NO, 'Without a seat']]} />
        <FilterSelect label="Order" value={sort ?? 'name'} onChange={(value) => setFilter('sort')(value === 'name' ? '' : value)} options={SORTS} />
      </div>
      <div className="overflow-hidden rounded-2xl border border-line bg-surface">
        {found.length === 0 ? (
          <EmptyState icon={UsersRound} title={data.guests.length === 0 ? 'There are no guests yet' : 'No guest fits these filters'} action={data.guests.length > 0 && <Button variant="secondary" onClick={() => setParams({}, { replace: true })}>Clear the filters</Button>} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] text-left text-sm">
              <thead className="bg-plain-50 text-[13px] text-ink-soft">
                <tr>
                  {['Guest', 'RSVP', 'Needs and wishes', 'Seat'].map((title) => (
                    <th key={title} scope="col" className="px-4 py-2.5 font-medium">
                      {title}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {found.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((guest) => (
                  <GuestRow key={guest.id} guest={guest} view={view} onOpen={setOpenGuestId} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={page} pageSize={PAGE_SIZE} total={found.length} noun="guests" onChange={(next) => setFilter('page')(next === 1 ? '' : String(next))} />
      </div>
      {openGuest && !form && <GuestDetails key={openGuest.id} guest={openGuest} onClose={() => setOpenGuestId(null)} onEdit={() => setForm({ guest: openGuest })} />}
      {family && isEditingFamily && (
        <FamilyForm
          family={family}
          onClose={() => setIsEditingFamily(false)}
          onDeleted={() => {
            setIsEditingFamily(false);
            setFilter('familyId')('');
          }}
        />
      )}
      {form && <GuestForm guest={form.guest} onClose={() => setForm(null)} />}
    </>
  );
}
