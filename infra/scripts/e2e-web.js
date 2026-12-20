/**
 * The way of a planner through the deployed app, in a real browser: `npm run e2e:web`.
 *
 * It opens the hosted site, or another address with `-- --url=http://localhost:5173`, and uses the real
 * Cognito, API, Step Functions and DynamoDB. Nothing is replaced. A temporary user works with a temporary
 * event; both are deleted at the end, also after a failure. Every result on the screen is compared with
 * what the API says. `-- --shots=<folder>` saves a picture of every screen.
 */
/* global document, window -- for the functions that run in the page */
import { strict as assert } from 'node:assert';
import { DescribeExecutionCommand, SFNClient } from '@aws-sdk/client-sfn';
import { chromium } from 'playwright';
import { checkSeating, createClient, createReport } from '../../packages/backend/scripts/smokeChecks.js';
import { requireProjectSession, runScript } from './lib/session.js';
import { readOutputs, readWebApp } from './lib/stacks.js';
import { createUserAdmin, newPassword, temporaryAddress } from './lib/users.js';

const JOB_LIMIT_MS = 120_000;
const option = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

await runScript(async () => {
  const { region } = await requireProjectSession();
  const outputs = await readOutputs();
  const url = (option('url') ?? (await readWebApp()).url).replace(/\/$/, '');
  const shots = option('shots');
  console.log(`Site: ${url}\n`);

  const users = createUserAdmin(outputs);
  const email = temporaryAddress('e2e');
  const [temporaryPassword, password] = [newPassword(), newPassword()];
  const report = createReport();
  const { step, part } = report;
  const tokens = {};
  const api = createClient({ baseUrl: outputs.ApiUrl, tokens, hasGateway: true });

  // The browser of this computer, so that no other one has to be downloaded.
  const browser = await chromium.launch({ channel: option('browser') ?? 'chrome' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const problems = [];
  const calls = [];
  // The browser itself reports every refused request. Those of the API are in `calls`, and the wrong password is on purpose.
  const isKnown = (address) => address.startsWith(outputs.ApiUrl) || address.startsWith('https://cognito-idp.');
  page.on('console', (message) => message.type() === 'error' && !(message.text().startsWith('Failed to load resource') && isKnown(message.location().url)) && problems.push(message.text().slice(0, 300)));
  page.on('pageerror', (error) => problems.push(String(error.stack).slice(0, 500)));
  page.on('response', (response) => {
    const request = response.request();
    if (response.url().startsWith(outputs.ApiUrl) && request.method() !== 'OPTIONS') calls.push({ method: request.method(), path: response.url().slice(outputs.ApiUrl.length), status: response.status(), at: Date.now() });
  });

  const shot = async (name) => shots && void (await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true }));
  const open = (name) => page.getByRole('navigation').getByRole('link', { name, exact: true }).click();
  const heading = (name) => page.getByRole('heading', { name, level: 1 }).waitFor();
  /** A number of the overview, as the planner sees it. */
  const tile = async (label) => Number((await page.locator('dl > div').filter({ has: page.getByText(label, { exact: true }) }).locator('dd').first().innerText()).replaceAll(',', ''));
  const seatedInDrawings = () => page.getByRole('img', { name: /seats taken$/ }).evaluateAll((drawings) => drawings.reduce((sum, drawing) => sum + Number(/: (\d+) of/.exec(drawing.getAttribute('aria-label'))[1]), 0));

  let event;
  let before;
  let after;
  /** Waits until the job has ended in the app, and checks that it was one execution of the real workflow. */
  async function waitForJob(mode) {
    await page.getByRole('status', { name: 'Optimization' }).waitFor();
    await page.getByRole('status', { name: 'Optimization' }).waitFor({ state: 'detached', timeout: JOB_LIMIT_MS });
    const { jobs } = await api.get(`${event}/jobs?limit=1`);
    assert.deepEqual([jobs[0].mode, jobs[0].status], [mode, 'SUCCEEDED'], jobs[0].errorMessage ?? undefined);
    const execution = await new SFNClient({ region }).send(new DescribeExecutionCommand({ executionArn: `${outputs.StateMachineArn.replace(':stateMachine:', ':execution:')}:${jobs[0].id}` }));
    assert.equal(execution.status, 'SUCCEEDED');
    const polls = calls.filter(({ path }) => path.endsWith(`/jobs/${jobs[0].id}`));
    const gaps = polls.slice(1).map(({ at }, i) => at - polls[i].at);
    assert.ok(gaps.every((gap) => gap >= 500), `The app asks for the job too often: every ${Math.min(...gaps)} ms.`);
    return jobs[0];
  }

  try {
    await users.create(email);
    await users.setPassword(email, temporaryPassword, { permanent: false });

    await part('Sign-in with Cognito', async () => {
      await step('the site opens and asks for the sign-in', async () => {
        const response = await page.goto(`${url}/events/evt_unknown/guests`);
        assert.equal(response.status(), 200);
        if (!url.startsWith('http://localhost')) assert.match(page.url(), /^https:/);
        await heading('Sign in');
        assert.equal(calls.length, 0, 'The app called the API without a sign-in.');
        await shot('01-sign-in');
      });
      const signIn = async (secret) => {
        await page.getByLabel('Email address').fill(email);
        await page.getByLabel('Password', { exact: true }).fill(secret);
        await page.getByRole('button', { name: 'Sign in' }).click();
      };
      await step('a wrong password is refused with a clear message', async () => {
        await signIn('not-the-password-1A');
        await page.getByText('The email address or the password is not correct.').waitFor();
      });
      await step('the first sign-in replaces the temporary password', async () => {
        await signIn(temporaryPassword);
        await heading('Choose your password');
        await page.getByLabel('New password', { exact: true }).fill(password);
        await page.getByLabel('Repeat the new password').fill(password);
        await page.getByRole('button', { name: 'Save and continue' }).click();
      });
      await step('the app goes to the requested address, and the API says that this event does not exist', async () => {
        await page.getByText('The event could not be loaded.').waitFor();
        assert.equal(new URL(page.url()).pathname, '/events/evt_unknown/guests');
        assert.ok(calls.some(({ path, status }) => path.startsWith('/events/evt_unknown') && status === 404));
      });
      await step('a reload keeps the session', async () => {
        await page.goto(`${url}/`);
        await heading('Your events');
        await page.getByText('You have no events yet').waitFor();
      });
      tokens.planner = await users.signIn(email, password);
    });
    if (!tokens.planner) return report.finish();

    await part('The sample wedding', async () => {
      await step('create an event and load the sample wedding', async () => {
        await page.getByRole('button', { name: 'New event' }).click();
        await page.getByLabel('Name').fill('Browser test');
        await page.getByLabel('Date').fill('2026-12-20');
        await page.getByRole('button', { name: 'Create event' }).click();
        await heading('Browser test');
        event = new URL(page.url()).pathname;
        await page.getByRole('button', { name: 'Load the sample wedding' }).click();
        await page.getByText('No seating plan yet').waitFor({ timeout: 60_000 });
      });
      await step('the overview shows the numbers of the API', async () => {
        const { summary } = await api.get(`${event}/summary`);
        const shown = Object.fromEntries(await Promise.all(['Guests', 'Confirmed', 'Pending', 'Declined', 'Tables', 'Seated', 'Without a seat', 'Free seats'].map(async (label) => [label, await tile(label)])));
        assert.deepEqual(shown, {
          Guests: summary.guests.totalGuests, Confirmed: summary.guests.confirmedCount, Pending: summary.guests.pendingCount, Declined: summary.guests.declinedCount,
          Tables: summary.tables.totalTables, Seated: 0, 'Without a seat': summary.guests.confirmedCount, 'Free seats': summary.tables.totalCapacity,
        });
        assert.deepEqual([shown.Confirmed, shown.Pending, shown.Declined, shown.Tables], [400, 24, 16, 48]);
      });
      await step('the guest list can be searched and filtered', async () => {
        await open('Guests');
        await heading('Guests');
        await page.getByText('of 440 guests').waitFor();
        await page.getByLabel('RSVP', { exact: true }).selectOption('PENDING');
        await page.getByText('of 24 guests').waitFor();
        await page.getByLabel('RSVP', { exact: true }).selectOption('');
        const { guests } = await api.get(`${event}/guests`);
        const { firstName, lastName } = guests[0];
        await page.getByLabel('Search by name or family').fill(`${firstName} ${lastName}`);
        await page.getByRole('row').filter({ hasText: `${firstName} ${lastName}` }).first().waitFor();
        assert.ok((await page.getByRole('row').count()) < 20);
        await shot('02-guests');
      });
      await step('the tables show their zone, seats and wheelchair seats', async () => {
        await open('Tables');
        await heading('Tables');
        const { summary } = await api.get(`${event}/summary`);
        assert.deepEqual([await tile('Warm tables'), await tile('Wheelchair seats')], [summary.tables.warmTables, summary.tables.totalWheelchairSlots]);
        assert.equal(await page.getByRole('link', { name: 'Show seats' }).count(), 48);
        await shot('03-tables');
      });
    });

    await part('The first seating plan', async () => {
      await step('the feasibility check finds enough seats of each kind', async () => {
        await open('Optimize');
        await page.getByRole('button', { name: 'Check', exact: true }).click();
        await page.getByText('Nothing speaks against a plan').waitFor();
      });
      await step('the optimization runs in Step Functions, and the app follows it', async () => {
        await page.getByRole('button', { name: 'Find seats for 400 guests' }).click();
        await waitForJob('FULL');
      });
      await step('the result is valid according to the backend', async () => {
        await page.getByText('Valid: all 7 required rules are met').waitFor();
        await page.getByText('400 of 400 confirmed guests seated.').waitFor();
        await page.getByText('This is the active plan').waitFor();
        before = await api.get(`${event}/plans/active`);
        const { guests } = await api.get(`${event}/guests`);
        checkSeating(before, guests.filter((guest) => guest.rsvpStatus === 'CONFIRMED').map((guest) => guest.id));
        await page.getByText(before.plan.scoreBreakdown.total.toFixed(1), { exact: true }).waitFor();
        await shot('04-first-result');
      });
      await step('the seating plan draws every guest at their table', async () => {
        await open('Seating plan');
        await heading('Seating plan');
        assert.equal(await page.getByRole('img', { name: /seats taken$/ }).count(), 48);
        assert.equal(await seatedInDrawings(), 400);
        await page.getByRole('button', { name: /^Table 02/ }).click();
        await page.getByRole('region', { name: 'Table 02' }).waitFor();
        await shot('05-seating-plan');
      });
    });
    if (!before) return report.finish();

    await part('A family answers at the last minute', async () => {
      let family;
      await step('the RSVPs of a family are changed together', async () => {
        await open('Late RSVPs');
        await heading('Late RSVPs');
        const button = page.getByRole('button', { name: /: everybody is coming$/ }).first();
        const name = (await button.getAttribute('aria-label')).replace(': everybody is coming', '');
        const [{ families }, { guests }] = await Promise.all([api.get(`${event}/families`), api.get(`${event}/guests`)]);
        family = guests.filter((guest) => guest.familyId === families.find((f) => f.name === name).id && guest.rsvpStatus !== 'CONFIRMED');
        assert.ok(family.length > 1);
        await button.click();
        await page.getByRole('button', { name: `Save ${family.length} answers` }).click();
        await page.getByText(`${family.length} guests to seat, 0 seats to free.`).waitFor();
        const saved = (await api.get(`${event}/guests`)).guests.filter((guest) => family.some(({ id }) => id === guest.id));
        assert.ok(saved.every((guest) => guest.rsvpStatus === 'CONFIRMED'));
      });
      await step('the app calls the plan outdated, and does not call it valid', async () => {
        await open('Overview');
        await page.getByText('The plan is older than the guest list').waitFor();
        await page.getByText('Verified for older data').waitFor();
        assert.equal(await tile('Without a seat'), family.length);
        await shot('06-outdated');
        await open('Late RSVPs');
      });
      await step('the plan is re-optimized in Step Functions', async () => {
        await page.getByRole('button', { name: 'Re-optimize the seating' }).click();
        const job = await waitForJob('INCREMENTAL');
        after = await api.get(`${event}/plans/${job.resultPlanId}`);
      });
      await step('the app shows which guests keep their table and which tables change', async () => {
        await page.getByRole('heading', { name: 'What changed' }).waitFor();
        const tableOf = new Map(before.assignments.map((seat) => [seat.guestId, seat.tableId]));
        const stayed = after.assignments.filter((seat) => tableOf.get(seat.guestId) === seat.tableId).length;
        await page.getByText(`(${stayed} of 400)`, { exact: false }).waitFor();
        assert.ok(stayed >= 380, `Only ${stayed} of 400 guests keep their table.`);
        assert.equal(await tile('New in the plan'), family.length);
        assert.equal(await tile('Other table'), 400 - stayed);
        await page.getByText('Valid: all 7 required rules are met').waitFor();
        await shot('07-what-changed');
        console.log(`        ${stayed} of 400 guests keep their table, ${family.length} guests are new`);
      });
      await step('the planner accepts the new plan, and the family has seats', async () => {
        await page.getByRole('button', { name: 'Use this plan' }).click();
        await page.getByText('This is the active plan').waitFor();
        const active = await api.get(`${event}/plans/active`);
        assert.equal(active.plan.id, after.plan.id);
        const { guests } = await api.get(`${event}/guests`);
        checkSeating(active, guests.filter((guest) => guest.rsvpStatus === 'CONFIRMED').map((guest) => guest.id));
        await open('Seating plan');
        await heading('Seating plan');
        assert.equal(await seatedInDrawings(), 400 + family.length);
        await page.getByLabel('Only changed tables').check();
        await page.getByText('changed since the previous plan').waitFor();
        await shot('08-changed-tables');
      });
      await step('the history has both plans, and the changes', async () => {
        await open('History');
        for (const text of ['Plan 1', 'Plan 2']) await page.getByRole('link', { name: new RegExp(text) }).waitFor();
        await page.getByText('RSVPs', { exact: false }).first().waitFor();
        await shot('09-history');
      });
    });

    await part('Phone and sign-out', async () => {
      await step('every screen fits on a phone', async () => {
        await page.setViewportSize({ width: 390, height: 844 });
        for (const [path, title] of [['', 'Browser test'], ['/guests', 'Guests'], ['/tables', 'Tables'], ['/seating', 'Seating plan'], ['/optimize', 'Optimize'], ['/rsvp', 'Late RSVPs'], ['/history', 'History']]) {
          await page.goto(`${url}${event}${path}`);
          await heading(title);
          assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0, `${title} is wider than the screen.`);
        }
        await page.setViewportSize({ width: 1440, height: 900 });
      });
      await step('signing out removes the tokens from the browser', async () => {
        await page.getByRole('button', { name: 'Sign out' }).click();
        await heading('Sign in');
        assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter((key) => /token/i.test(key))), []);
        await page.goto(`${url}${event}`);
        await heading('Sign in');
      });
      await step('the browser reported no errors, and the API refused nothing', () => {
        assert.deepEqual(problems, []);
        assert.deepEqual(calls.filter(({ status, path }) => status >= 400 && !path.startsWith('/events/evt_unknown')), []);
      });
    });
  } finally {
    await part('Cleanup', async () => {
      await browser.close();
      if (tokens.planner) {
        await step('delete the events of the temporary user', async () => {
          for (const { id } of (await api.get('/events')).events) await api.call(202, 'DELETE', `/events/${id}`);
          for (const end = Date.now() + 60_000; event; await new Promise((resolve) => setTimeout(resolve, 1000))) {
            const { status } = await fetch(`${outputs.ApiUrl}${event}`, { headers: { authorization: `Bearer ${tokens.planner}` } });
            if (status === 404) break;
            if (Date.now() > end) throw new Error('The event is still stored.');
          }
        });
      }
      await step('delete the temporary user', () => users.remove(email));
    });
  }
  if (problems.length > 0) console.log(`\nReported by the browser:\n${[...new Set(problems)].join('\n')}`);
  return report.finish();
});
