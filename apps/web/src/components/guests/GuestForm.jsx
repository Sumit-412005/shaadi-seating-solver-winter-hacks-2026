import { useState } from 'react';
import { useApi } from '../../auth/AuthContext.jsx';
import { useAction } from '../../hooks/useAction.js';
import { RSVP_LABEL, VIP_LABEL, ZONE_LABEL } from '../../lib/labels.js';
import { compareText, guestName } from '../../lib/seating.js';
import { useEventData } from '../../state/EventData.jsx';
import { useNotify } from '../../state/Notices.jsx';
import { Button } from '../ui/Button.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { ErrorAlert } from '../ui/Feedback.jsx';
import { Checkbox, SelectField, TextField } from '../ui/Field.jsx';

const NEW_FAMILY = 'new';
const EMPTY = { firstName: '', lastName: '', familyId: null, rsvpStatus: 'CONFIRMED', requiresWheelchair: false, requiresWarmSeating: false, preferredZone: null, vipTier: 'NONE', dietaryNotes: '' };
const FIELDS = Object.keys(EMPTY);

/** Add a guest, or change one. @param {{ guest?: object|null, onClose: () => void }} props */
export function GuestForm({ guest = null, onClose }) {
  const { eventId, data, refresh } = useEventData();
  const api = useApi();
  const notify = useNotify();
  const [values, setValues] = useState(() => Object.fromEntries(FIELDS.map((field) => [field, (guest ?? EMPTY)[field]])));
  const [newFamilyName, setNewFamilyName] = useState('');
  const set = (field) => (value) => setValues((previous) => ({ ...previous, [field]: value }));

  const save = useAction(async () => {
    const isNewFamily = values.familyId === NEW_FAMILY;
    try {
      const familyId = isNewFamily ? (await api.createFamily(eventId, { name: newFamilyName.trim() })).id : values.familyId;
      // If the guest is refused below, the family exists already and a second attempt must not create it again.
      if (isNewFamily) setValues((previous) => ({ ...previous, familyId }));
      const input = { ...values, familyId };
      const saved = guest ? await api.updateGuest(eventId, guest.id, { ...input, version: guest.version }) : await api.createGuest(eventId, input);
      notify(guest ? `${guestName(saved)} was updated.` : `${guestName(saved)} was added.`);
    } finally {
      await refresh([...(isNewFamily ? ['families'] : []), 'guests', 'summary']);
    }
    onClose();
  });

  return (
    <Dialog
      title={guest ? `Edit ${guestName(guest)}` : 'Add a guest'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="guest-form" isBusy={save.isRunning}>
            {guest ? 'Save' : 'Add guest'}
          </Button>
        </>
      }
    >
      <form
        id="guest-form"
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.run();
        }}
      >
        <TextField label="First name" required maxLength={120} value={values.firstName} onChange={set('firstName')} autoComplete="off" />
        <TextField label="Last name" maxLength={120} value={values.lastName} onChange={set('lastName')} autoComplete="off" />
        <SelectField
          label="Family"
          value={values.familyId ?? ''}
          onChange={(id) => set('familyId')(id || null)}
          options={[['', 'Without a family'], [NEW_FAMILY, 'New family…'], ...data.families.map(({ id, name }) => [id, name]).sort((a, b) => compareText(a[1], b[1]))]}
        />
        <SelectField label="RSVP" value={values.rsvpStatus} onChange={set('rsvpStatus')} options={Object.entries(RSVP_LABEL)} />
        {values.familyId === NEW_FAMILY && <TextField label="Name of the new family" required maxLength={120} value={newFamilyName} onChange={setNewFamilyName} className="sm:col-span-2" autoComplete="off" />}
        <div className="flex flex-col gap-3 rounded-xl bg-plain-50 p-4 sm:col-span-2">
          <Checkbox label="Needs a wheelchair seat" hint="Always respected" checked={values.requiresWheelchair} onChange={set('requiresWheelchair')} />
          <Checkbox label="Needs a warm table" hint="Always respected, for example for grandparents" checked={values.requiresWarmSeating} onChange={set('requiresWarmSeating')} />
        </div>
        <SelectField label="Prefers" hint="Respected where possible" value={values.preferredZone ?? ''} onChange={(zone) => set('preferredZone')(zone || null)} options={[['', 'No preference'], ...Object.entries(ZONE_LABEL).map(([zone, label]) => [zone, `${label} tables`])]} />
        <SelectField label="VIP" value={values.vipTier} onChange={set('vipTier')} options={Object.entries(VIP_LABEL)} />
        <TextField label="Dietary notes" maxLength={500} value={values.dietaryNotes} onChange={set('dietaryNotes')} className="sm:col-span-2" />
        <ErrorAlert error={save.error} title="The guest was not saved." className="sm:col-span-2" />
      </form>
    </Dialog>
  );
}
