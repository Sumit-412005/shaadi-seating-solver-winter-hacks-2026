import { useState } from 'react';
import { useApi } from '../../auth/AuthContext.jsx';
import { useAction } from '../../hooks/useAction.js';
import { SHAPE_LABEL, ZONE_LABEL } from '../../lib/labels.js';
import { suggestTableLabel } from '../../lib/seating.js';
import { useEventData } from '../../state/EventData.jsx';
import { useNotify } from '../../state/Notices.jsx';
import { Button } from '../ui/Button.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { ErrorAlert } from '../ui/Feedback.jsx';
import { SelectField, TextField } from '../ui/Field.jsx';

/** Add a table, or change one. @param {{ table?: object|null, onClose: () => void }} props */
export function TableForm({ table = null, onClose }) {
  const { eventId, data, refresh } = useEventData();
  const api = useApi();
  const notify = useNotify();
  const [values, setValues] = useState(() => ({
    label: table?.label ?? suggestTableLabel(data.tables),
    capacity: String(table?.capacity ?? data.event.defaultTableCapacity),
    wheelchairSlots: String(table?.wheelchairSlots ?? 0),
    zone: table?.zone ?? 'NEUTRAL',
    shape: table?.shape ?? 'ROUND',
  }));
  const set = (field) => (value) => setValues((previous) => ({ ...previous, [field]: value }));

  const save = useAction(async () => {
    const input = { ...values, capacity: Number(values.capacity), wheelchairSlots: Number(values.wheelchairSlots) };
    try {
      const saved = table ? await api.updateTable(eventId, table.id, { ...input, version: table.version }) : await api.createTable(eventId, input);
      notify(table ? `${saved.label} was updated.` : `${saved.label} was added.`);
    } finally {
      // After a refusal too: the form that is opened next has to show the table as it is stored.
      await refresh(['tables', 'summary']);
    }
    onClose();
  });

  return (
    <Dialog
      title={table ? `Edit ${table.label}` : 'Add a table'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="table-form" isBusy={save.isRunning}>
            {table ? 'Save' : 'Add table'}
          </Button>
        </>
      }
    >
      <form
        id="table-form"
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.run();
        }}
      >
        <TextField label="Name" required maxLength={60} value={values.label} onChange={set('label')} className="sm:col-span-2" autoComplete="off" />
        <TextField label="Seats" type="number" required min={1} max={30} value={values.capacity} onChange={set('capacity')} />
        <TextField label="Wheelchair seats" type="number" required min={0} max={values.capacity || 30} value={values.wheelchairSlots} onChange={set('wheelchairSlots')} hint="Part of the seats above" />
        <SelectField label="Zone" value={values.zone} onChange={set('zone')} options={Object.entries(ZONE_LABEL)} hint="Warm: near the heaters. Draughty: near doors or outside." />
        <SelectField label="Shape" value={values.shape} onChange={set('shape')} options={Object.entries(SHAPE_LABEL)} />
        <ErrorAlert error={save.error} title="The table was not saved." className="sm:col-span-2" />
      </form>
    </Dialog>
  );
}
