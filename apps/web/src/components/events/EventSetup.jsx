import { FileUp, PartyPopper } from 'lucide-react';
import { useRef } from 'react';
import { useApi } from '../../auth/AuthContext.jsx';
import { useAction } from '../../hooks/useAction.js';
import { count } from '../../lib/format.js';
import { readImportFile } from '../../lib/importFile.js';
import { useEventData } from '../../state/EventData.jsx';
import { useNotify } from '../../state/Notices.jsx';
import { Button, ButtonLink } from '../ui/Button.jsx';
import { Card } from '../ui/Card.jsx';
import { EmptyState, ErrorAlert } from '../ui/Feedback.jsx';

/** For an event without guests: the ways to fill it (`FR-15`). */
export function EventSetup() {
  const { eventId, reload } = useEventData();
  const api = useApi();
  const notify = useNotify();
  const file = useRef(null);
  const fill = useAction(async (importData) => {
    const { status, counts, failures } = await importData();
    if (status !== 'COMPLETED') throw Object.assign(new Error(`${count(failures.length, 'row')} could not be stored. Start the same import again: only the missing rows are added.`), { details: failures.map(({ externalId, reason }) => ({ message: `${externalId}: ${reason}` })) });
    notify(`${count(counts.guests.created, 'guest')} and ${count(counts.tables.created, 'table')} were added.`);
    await reload();
  });
  return (
    <Card>
      <EmptyState
        icon={PartyPopper}
        title="Fill this event with guests and tables"
        action={
          <>
            <Button icon={PartyPopper} isBusy={fill.isRunning} onClick={() => fill.run(() => api.importSample(eventId))}>
              Load the sample wedding
            </Button>
            <Button variant="secondary" icon={FileUp} disabled={fill.isRunning} onClick={() => file.current.click()}>
              Import a JSON file
            </Button>
            <ButtonLink variant="quiet" to={`/events/${eventId}/guests`}>
              Add guests by hand
            </ButtonLink>
          </>
        }
      >
        The sample has 400 confirmed guests, 24 open answers, 16 refusals and 48 tables.
      </EmptyState>
      <input
        ref={file}
        type="file"
        accept=".json,application/json"
        aria-label="Import file"
        className="hidden"
        onChange={(e) => {
          const [chosen] = e.target.files;
          e.target.value = '';
          if (chosen) fill.run(async () => api.importDocument(eventId, readImportFile(await chosen.text(), eventId)));
        }}
      />
      <ErrorAlert error={fill.error} title="The import was not completed." />
    </Card>
  );
}
