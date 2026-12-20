import { validateAdjustment } from '@shaadi/validator';
import { useMemo, useState } from 'react';
import { useApi } from '../../auth/AuthContext.jsx';
import { useAction } from '../../hooks/useAction.js';
import { isOutdated } from '../../lib/errors.js';
import { ZONE_LABEL } from '../../lib/labels.js';
import { guestName, seatsOfTable, withNames } from '../../lib/seating.js';
import { useEventData } from '../../state/EventData.jsx';
import { useNotify } from '../../state/Notices.jsx';
import { Button } from '../ui/Button.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { Alert, ErrorAlert } from '../ui/Feedback.jsx';
import { SelectField } from '../ui/Field.jsx';

/** A taken seat means a swap. @returns {object} The adjustment for the backend, without the plan version. */
const adjustmentFor = (guest, tableId, slot) =>
  slot.seat ? { type: 'SWAP', guestIdA: guest.id, guestIdB: slot.seat.guestId } : { type: 'MOVE', guestId: guest.id, toTableId: tableId, toSeatNumber: slot.seatNumber };

/**
 * Move a guest to a free seat, or swap with somebody (`FR-11`). The same rules as in the backend run here
 * first, so that the planner sees problems while choosing. The backend still decides.
 * @param {{ guest: object, onClose: () => void }} props
 */
export function MoveGuestDialog({ guest, onClose }) {
  const { eventId, data, view, plan, refresh } = useEventData();
  const api = useApi();
  const notify = useNotify();
  const [tableId, setTableId] = useState(view.seatOf.get(guest.id).tableId);
  const [seatNumber, setSeatNumber] = useState(null);

  // The chosen table can be deleted while this is open.
  const table = view.tableById.get(tableId);
  const slots = table ? seatsOfTable(table, view) : [];
  const slot = slots.find((s) => s.seatNumber === seatNumber) ?? null;
  const adjustment = slot && adjustmentFor(guest, tableId, slot);

  const problems = useMemo(() => {
    const target = view.tableById.get(tableId);
    const chosen = target && seatsOfTable(target, view).find((s) => s.seatNumber === seatNumber);
    if (!chosen) return [];
    const { event, families, guests, relationships, tables, assignments } = data;
    const { errors, violations } = validateAdjustment({ snapshot: { event, families, guests, relationships, tables }, assignments, adjustment: adjustmentFor(guest, tableId, chosen), mode: plan.sourceMode });
    return [...new Set([...errors, ...violations].map(({ message }) => message))];
  }, [data, view, plan, guest, tableId, seatNumber]);

  const save = useAction(async () => {
    try {
      await api.adjustPlan(eventId, plan.id, { ...adjustment, planVersion: plan.version });
    } catch (error) {
      // The plan has changed, or another one is active now, or only the answer got lost.
      if (error.status === 409 || error.isUncertain) await refresh(['summary']);
      throw error;
    }
    await refresh(['summary']);
    notify(slot.seat ? `${guestName(guest)} and ${guestName(slot.guest)} have swapped seats.` : `${guestName(guest)} now sits at ${table.label}.`);
    onClose();
  });

  return (
    <Dialog
      title={`Move ${guestName(guest)}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save.run} isBusy={save.isRunning} disabled={!slot}>
            {slot?.seat ? 'Swap seats' : 'Move here'}
          </Button>
        </>
      }
    >
      <SelectField
        label="Table"
        value={tableId}
        onChange={(id) => {
          setTableId(id);
          setSeatNumber(null);
          save.clearError();
        }}
        options={view.sortedTables.map((table) => [table.id, `${table.label} – ${ZONE_LABEL[table.zone].toLowerCase()}, ${table.capacity - (view.seatsAt.get(table.id)?.size ?? 0)} free`])}
      />
      <fieldset className="mt-4">
        <legend className="mb-2 text-sm font-medium">Seat</legend>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {slots.map((option) => {
            const isOwn = option.seat?.guestId === guest.id;
            const isLocked = Boolean(option.seat?.isLocked);
            return (
              <label key={option.seatNumber} className="flex cursor-pointer items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm has-checked:border-brand-600 has-checked:bg-brand-50 has-disabled:cursor-not-allowed has-disabled:bg-plain-50 has-disabled:text-ink-faint">
                <input
                  type="radio"
                  name="seat"
                  className="accent-brand-700"
                  checked={seatNumber === option.seatNumber}
                  disabled={isOwn || isLocked}
                  onChange={() => {
                    setSeatNumber(option.seatNumber);
                    save.clearError();
                  }}
                />
                <span>
                  {option.seatNumber}. {isOwn ? 'sits here now' : option.seat ? `swap with ${guestName(option.guest)}${isLocked ? ' (locked)' : ''}` : 'free'}
                  {option.slotType === 'WHEELCHAIR' && ' · wheelchair seat'}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      {problems.length > 0 && !save.error && (
        <Alert tone="note" title="This change would break a rule" className="mt-4">
          <ul className="list-disc pl-4">
            {problems.slice(0, 5).map((problem) => (
              <li key={problem}>{withNames(problem, view)}</li>
            ))}
          </ul>
        </Alert>
      )}
      <ErrorAlert error={save.error} title={isOutdated(save.error) ? 'The plan has changed in the meantime. It was loaded again, so check the seat and try once more.' : 'The guest was not moved.'} className="mt-4" />
    </Dialog>
  );
}
