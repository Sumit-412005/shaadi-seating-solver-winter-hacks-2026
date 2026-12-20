import { useState } from 'react';
import { useAction } from '../../hooks/useAction.js';
import { Button } from '../ui/Button.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { ErrorAlert } from '../ui/Feedback.jsx';
import { TextField } from '../ui/Field.jsx';

/**
 * Create an event, or change one.
 * @param {{ event?: object|null, onSave: (values: { name: string, eventDate: string, venueName: string }) => Promise<void>, onClose: () => void }} props
 */
export function EventForm({ event = null, onSave, onClose }) {
  const [values, setValues] = useState({ name: event?.name ?? '', eventDate: event?.eventDate ?? '', venueName: event?.venueName ?? '' });
  const set = (field) => (value) => setValues((previous) => ({ ...previous, [field]: value }));
  const save = useAction(() => onSave(values));
  return (
    <Dialog
      title={event ? 'Edit the event' : 'New event'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="event-form" isBusy={save.isRunning}>
            {event ? 'Save' : 'Create event'}
          </Button>
        </>
      }
    >
      <form
        id="event-form"
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.run();
        }}
      >
        <TextField label="Name" required maxLength={120} value={values.name} onChange={set('name')} placeholder="Reception of Ananya and Kabir" autoComplete="off" />
        <TextField label="Date" type="date" required value={values.eventDate} onChange={set('eventDate')} />
        <TextField label="Venue" maxLength={120} value={values.venueName} onChange={set('venueName')} autoComplete="off" />
        <ErrorAlert error={save.error} title={event ? 'The event was not changed.' : 'The event was not created.'} />
      </form>
    </Dialog>
  );
}
