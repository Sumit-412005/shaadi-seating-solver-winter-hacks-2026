import { HeartHandshake, Split, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useApi } from '../../auth/AuthContext.jsx';
import { useAction } from '../../hooks/useAction.js';
import { PRIORITY_LABEL } from '../../lib/labels.js';
import { filterGuests, guestName } from '../../lib/seating.js';
import { useEventData } from '../../state/EventData.jsx';
import { Button } from '../ui/Button.jsx';
import { ErrorAlert } from '../ui/Feedback.jsx';
import { SearchField, SegmentedControl, SelectField, TextField } from '../ui/Field.jsx';

const MAX_SUGGESTIONS = 6;

/** Friends and conflicts of a guest: list, add, remove (`FR-06`, `FR-07`). @param {{ guest: object }} props */
export function Relationships({ guest }) {
  const { eventId, data, view, refresh } = useEventData();
  const api = useApi();
  const [type, setType] = useState('CONFLICT');
  const [search, setSearch] = useState('');
  const [priority, setPriority] = useState('1');
  const [notes, setNotes] = useState('');

  const own = data.relationships.filter((r) => r.guestIdA === guest.id || r.guestIdB === guest.id).map((r) => ({ ...r, other: view.guestById.get(r.guestIdA === guest.id ? r.guestIdB : r.guestIdA) }));
  const known = new Set([guest.id, ...own.map(({ other }) => other?.id)]);
  const suggestions = search.trim() ? filterGuests(data.guests, view, { search }).filter(({ id }) => !known.has(id)).slice(0, MAX_SUGGESTIONS) : [];

  const change = useAction(async (action) => {
    try {
      await action();
      setSearch('');
      setNotes('');
    } finally {
      await refresh(['relationships', 'summary']);
    }
  });

  const add = (other) => change.run(() => api.createRelationship(eventId, { guestIdA: guest.id, guestIdB: other.id, type, ...(type === 'FRIEND' ? { priority: Number(priority) } : {}), ...(notes.trim() ? { notes: notes.trim() } : {}) }));

  return (
    <section aria-label="Relationships">
      <h3 className="mb-2 text-sm font-semibold">Friends and conflicts</h3>
      {own.length === 0 && <p className="text-sm text-ink-faint">None yet.</p>}
      <ul className="flex flex-col gap-1">
        {own.map((relationship) => {
          const isConflict = relationship.type === 'CONFLICT';
          const Icon = isConflict ? Split : HeartHandshake;
          return (
            <li key={relationship.id} className="flex items-center gap-2 text-sm">
              <Icon aria-hidden className={`size-4 shrink-0 ${isConflict ? 'text-bad-600' : 'text-brand-600'}`} />
              <span className="flex-1">
                {isConflict ? 'Must not share a table with' : 'Friend of'} <span className="font-medium">{guestName(relationship.other)}</span>
                {!isConflict && <span className="text-ink-faint"> ({PRIORITY_LABEL[relationship.priority].toLowerCase()} priority)</span>}
                {relationship.notes && <span className="block text-[13px] text-ink-faint">{relationship.notes}</span>}
              </span>
              <button type="button" aria-label={`Remove the relationship with ${guestName(relationship.other)}`} disabled={change.isRunning} onClick={() => change.run(() => api.deleteRelationship(eventId, relationship.id))} className="rounded p-1.5 text-ink-faint hover:bg-bad-50 hover:text-bad-600">
                <Trash2 aria-hidden className="size-4" />
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex flex-col gap-2 rounded-xl bg-plain-50 p-3">
        <SegmentedControl label="Type of the relationship" size="sm" value={type} onChange={setType} options={[['CONFLICT', 'Keep apart'], ['FRIEND', 'Seat together']]} />
        {type === 'FRIEND' && <SelectField label="Priority" value={priority} onChange={setPriority} options={Object.entries(PRIORITY_LABEL)} />}
        <TextField label="Notes (optional)" maxLength={500} value={notes} onChange={setNotes} autoComplete="off" />
        <SearchField label="Name of the other guest" value={search} onChange={setSearch} />
        {suggestions.length > 0 && (
          <ul className="flex flex-col rounded-lg border border-line bg-surface p-1">
            {suggestions.map((other) => (
              <li key={other.id}>
                <Button variant="quiet" size="sm" className="w-full !justify-start" disabled={change.isRunning} onClick={() => add(other)}>
                  {guestName(other)} <span className="font-normal text-ink-faint">{view.familyById.get(other.familyId)?.name}</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ErrorAlert error={change.error} title="The relationship was not changed." className="mt-3" />
    </section>
  );
}
