/**
 * The wedding for demonstrations, in the deployed backend: `npm run demo:seed`.
 *
 * It uses only the public API, signed in as the demo planner, so the event is made like any other. Every
 * step first looks at what is there: a second run creates nothing and changes no guest, table or plan.
 * The sign-in is in `.env.demo`, which Git ignores. Nothing of it is printed. `-- --reset-password` makes
 * a new password, for example after the file was lost.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { createClient } from '../../packages/backend/scripts/smokeChecks.js';
import { SetupError, requireProjectSession, runScript } from './lib/session.js';
import { readOutputs } from './lib/stacks.js';
import { createUserAdmin, newPassword } from './lib/users.js';

const FILE = fileURLToPath(new URL('../../.env.demo', import.meta.url));
const EMAIL = 'demo-planner@example.com';
const EVENT = { name: 'Wedding of Ananya and Kabir', eventDate: '2026-12-20', venueName: 'Garden Pavilion, New Delhi' };

await runScript(async () => {
  await requireProjectSession();
  const outputs = await readOutputs();
  const users = createUserAdmin(outputs);

  const stored = existsSync(FILE) ? parseEnv(readFileSync(FILE, 'utf8')) : {};
  const isNew = await users.create(EMAIL);
  let password = stored.DEMO_PASSWORD;
  if (isNew || process.argv.includes('--reset-password')) {
    password = newPassword();
    // First the file: a password that nobody knows would be of no use.
    writeFileSync(FILE, `# Sign-in of the demo planner, for the development stack only. Do not commit this file.\nDEMO_EMAIL=${EMAIL}\nDEMO_PASSWORD=${password}\n`, { mode: 0o600 });
    await users.setPassword(EMAIL, password);
  }
  if (!password) throw new SetupError('The demo planner exists, but .env.demo is missing. Run "npm run demo:seed -- --reset-password".');
  console.log(`Demo planner: ${isNew ? 'created' : 'already there'}. The sign-in is in .env.demo.`);

  const token = await users.signIn(EMAIL, password).catch((error) => {
    if (error.name === 'NotAuthorizedException') throw new SetupError('The password in .env.demo is not correct any more. Run "npm run demo:seed -- --reset-password".');
    throw error;
  });
  const api = createClient({ baseUrl: outputs.ApiUrl, tokens: { planner: token }, hasGateway: true });

  const { events } = await api.get('/events?limit=100');
  const found = events.find(({ name }) => name === EVENT.name);
  const event = found ?? (await api.post('/events', EVENT, 201)).event;
  console.log(`Event:        ${found ? 'already there' : 'created'} (${event.id})`);

  const path = `/events/${event.id}`;
  let { summary } = await api.get(`${path}/summary`);
  if (summary.guests.totalGuests === 0) {
    const { import: result } = await api.post(`${path}/import/sample`);
    if (result.status !== 'COMPLETED') throw new SetupError('Some records were not stored. Run the same command again: only the missing ones are added.');
    ({ summary } = await api.get(`${path}/summary`));
  }
  const { guests, tables, activePlan } = summary;
  console.log(`Guests:       ${guests.confirmedCount} confirmed, ${guests.pendingCount} pending, ${guests.declinedCount} declined\nTables:       ${tables.totalTables}\nPlan:         ${activePlan ? `plan ${activePlan.planNumber} is active` : 'none yet'}`);
});
