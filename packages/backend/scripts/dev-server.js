/**
 * Local backend for development: `npm run dev:backend`, or `npm run dev:backend -- --sample` to start with
 * an event that has the 400-guest sample wedding and an active plan. Settings come from the environment or
 * from `.env` (see `.env.example`). All data is in memory and gone when the server stops.
 */
import { createLocalClient } from '../src/local/httpEvent.js';
import { readLocalUsers } from '../src/local/localAuth.js';
import { createLocalBackend } from '../src/local/localBackend.js';
import { createLocalServer } from '../src/local/localServer.js';
import { createLogger } from '../src/utils/logger.js';

if (process.env.NODE_ENV === 'production' || process.env.AWS_LAMBDA_FUNCTION_NAME) {
  throw new Error('This server has no real sign-in and no database. It is for development only.');
}

const { PORT = '3001', LOG_LEVEL = 'info', WEB_ORIGIN = 'http://localhost:5173', LOCAL_AUTH_USERS } = process.env;
const users = readLocalUsers(LOCAL_AUTH_USERS);
const [[firstToken, firstUser]] = users;
const logger = createLogger({ level: LOG_LEVEL });
const backend = createLocalBackend({ logger });

/** @returns {Promise<string>} ID of an event with guests, tables and an active plan. */
async function createSampleEvent() {
  const call = createLocalClient(backend.api, { sub: firstUser });
  const { body } = await call('POST', '/events', { name: 'Sample wedding', eventDate: '2026-12-20' });
  const event = `/events/${body.event.id}`;
  const { status } = await call('POST', `${event}/import/sample`);
  if (status !== 200) throw new Error(`The sample data could not be loaded (${status}).`);
  await call('POST', `${event}/optimize`, { activateOnSuccess: true });
  await backend.idle();
  return body.event.id;
}

const sampleEventId = process.argv.includes('--sample') ? await createSampleEvent() : null;

const server = createLocalServer({ api: backend.api, users, webOrigin: WEB_ORIGIN, logger });
server.listen(Number(PORT), '127.0.0.1', () => {
  console.log(`Backend:  http://127.0.0.1:${server.address().port}/api/v1  (data in memory only)`);
  console.log(LOCAL_AUTH_USERS ? `Sign-in:  the tokens in LOCAL_AUTH_USERS (${users.size})` : `Sign-in:  Authorization: Bearer ${firstToken}`);
  if (sampleEventId) console.log(`Sample:   /events/${sampleEventId}  (user "${firstUser}")`);
});
