import { useState } from 'react';
import { useApi } from '../../auth/AuthContext.jsx';
import { useAction } from '../../hooks/useAction.js';
import { useEventData } from '../../state/EventData.jsx';
import { useNotify } from '../../state/Notices.jsx';
import { Button } from '../ui/Button.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { ErrorAlert } from '../ui/Feedback.jsx';
import { TextField } from '../ui/Field.jsx';

/** Rename a family, or delete it. Its guests stay. @param {{ family: object, onClose: () => void, onDeleted: () => void }} props */
export function FamilyForm({ family, onClose, onDeleted }) {
  const { eventId, refresh } = useEventData();
  const api = useApi();
  const notify = useNotify();
  const [name, setName] = useState(family.name);
  const save = useAction(async () => {
    try {
      await api.updateFamily(eventId, family.id, { name: name.trim(), version: family.version });
    } finally {
      await refresh(['families', 'summary']);
    }
    onClose();
  });
  const remove = useAction(async () => {
    try {
      await api.deleteFamily(eventId, family.id);
      notify(`${family.name} was deleted. Its guests are still there.`);
      onDeleted();
    } finally {
      await refresh(['families', 'guests', 'summary']);
    }
  });
  return (
    <Dialog
      title={`Edit ${family.name}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="danger" className="mr-auto" onClick={remove.run} isBusy={remove.isRunning} disabled={save.isRunning}>
            Delete the family
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="family-form" isBusy={save.isRunning} disabled={remove.isRunning}>
            Save
          </Button>
        </>
      }
    >
      <form
        id="family-form"
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.run();
        }}
      >
        <TextField label="Name of the family" required maxLength={120} value={name} onChange={setName} autoComplete="off" />
        <p className="text-sm text-ink-soft">To move a guest to another family, edit the guest. If you delete the family, its guests stay without a family.</p>
        <ErrorAlert error={save.error ?? remove.error} title="The family was not changed." />
      </form>
    </Dialog>
  );
}
