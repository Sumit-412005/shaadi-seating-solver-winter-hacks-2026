/**
 * What the screens say when an answer gets lost, or when the event has changed since they were loaded. They
 * never call something "not saved" that was stored, and never show an old answer as the current one.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, test } from 'vitest';
import { createWorld } from '../../../../packages/backend/test/helpers/backend.js';
import { connect, heading, json, renderApp, tile } from '../helpers/app.jsx';

let world;
let server;
beforeEach(async () => {
  world = await createWorld();
  server = connect(world);
});

const OLDER_DATA = 'This page may show older data, because the newest could not be loaded.';
const UNCERTAIN = 'It is not certain whether this worked.';

const rows = () => screen.getAllByRole('row').slice(1);
const dialog = () => within(screen.getByRole('dialog'));
const guestsNamed = async (firstName) => (await world.snapshot()).guests.filter((guest) => guest.firstName === firstName);
const addElders = async (number) => {
  for (let n = 1; n <= number; n++) await world.must(201, 'POST', `${world.event}/guests`, { firstName: `Elder ${n}`, requiresWarmSeating: true });
};

/** Lets matching requests fail with a server error, from `start` to `stop`. */
function outage(pattern) {
  let isDown = false;
  server.answer(pattern, (next) => (isDown ? json(500, { error: { code: 'INTERNAL_ERROR', message: 'Something went wrong on the server.', details: [], requestId: 'r' } }) : next()));
  return { start: () => (isDown = true), stop: () => (isDown = false) };
}

describe('a change that was stored, while the new data cannot be loaded', () => {
  test('a guest is added once, and the list can be loaded later', async () => {
    const guests = outage(/GET .*\/guests$/);
    const { user } = renderApp({ path: `${world.event}/guests` });
    await user.click(await screen.findByRole('button', { name: 'Add guest' }));
    await user.type(screen.getByLabelText('First name'), 'Nisha');
    guests.start();
    await user.click(dialog().getByRole('button', { name: 'Add guest' }));
    expect(await screen.findByText('Nisha was added.')).toBeInTheDocument();
    expect(await screen.findByText(OLDER_DATA)).toBeInTheDocument();
    expect(screen.queryByText('The guest was not saved.')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await guestsNamed('Nisha')).toHaveLength(1);

    guests.stop();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Nisha' })).toBeInTheDocument();
    expect(screen.queryByText(OLDER_DATA)).not.toBeInTheDocument();
  });

  test('a table is added once', async () => {
    const tables = outage(/GET .*\/tables$/);
    const { user } = renderApp({ path: `${world.event}/tables` });
    await user.click(await screen.findByRole('button', { name: 'Add table' }));
    tables.start();
    await user.click(dialog().getByRole('button', { name: 'Add table' }));
    expect(await screen.findByText(OLDER_DATA)).toBeInTheDocument();
    expect(screen.queryByText('The table was not saved.')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect((await world.snapshot()).tables).toHaveLength(4);
  });

  test('RSVPs are saved, and nothing says the opposite', async () => {
    const guests = outage(/GET .*\/guests$/);
    const { user } = renderApp({ path: `${world.event}/rsvp` });
    await user.click(within(await screen.findByRole('group', { name: 'RSVP of Lalit' })).getByLabelText('Confirmed'));
    guests.start();
    await user.click(screen.getByRole('button', { name: 'Save 1 answer' }));
    expect(await screen.findByText(OLDER_DATA)).toBeInTheDocument();
    expect(screen.getByText('1 RSVP saved.')).toBeInTheDocument();
    expect(screen.queryByText('No RSVP was saved.')).not.toBeInTheDocument();
    expect(await world.getGuest('g12')).toMatchObject({ rsvpStatus: 'CONFIRMED' });
  });

  test('a plan is activated', async () => {
    const job = await world.runJob('optimize');
    const summary = outage(/GET .*\/summary$/);
    const { user } = renderApp({ path: `${world.event}/plans/${job.resultPlanId}` });
    const use = await screen.findByRole('button', { name: 'Use this plan' });
    summary.start();
    await user.click(use);
    expect(await screen.findByText('Plan 1 is now the active plan.')).toBeInTheDocument();
    expect(await screen.findByText(OLDER_DATA)).toBeInTheDocument();
    expect(screen.queryByText('The plan was not activated.')).not.toBeInTheDocument();
    expect((await world.getEvent()).activePlanId).toBe(job.resultPlanId);
  });

  test('a guest who is deleted and still in the list does not go without a word', async () => {
    const guests = outage(/GET .*\/guests$/);
    const { user } = renderApp({ path: `${world.event}/guests?search=jaya` });
    await user.click(await screen.findByRole('button', { name: 'Jaya' }));
    await user.click(dialog().getByRole('button', { name: 'Delete' }));
    guests.start();
    await user.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText(OLDER_DATA)).toBeInTheDocument();
    expect(await guestsNamed('Jaya')).toEqual([]);
  });

  test('a window that stays open says it too', async () => {
    const relationships = outage(/GET .*\/relationships$/);
    const { user } = renderApp({ path: `${world.event}/guests?search=jaya` });
    await user.click(await screen.findByRole('button', { name: 'Jaya' }));
    await user.type(dialog().getByLabelText('Name of the other guest'), 'hari');
    relationships.start();
    await user.click(dialog().getByRole('button', { name: /^Hari/ }));
    expect(await dialog().findByText(OLDER_DATA)).toBeInTheDocument();
    expect(dialog().queryByText('The relationship was not changed.')).not.toBeInTheDocument();
    relationships.stop();
    await user.click(dialog().getByRole('button', { name: 'Try again' }));
    expect(await dialog().findByRole('button', { name: 'Remove the relationship with Hari' })).toBeInTheDocument();
  });
});

describe('a change whose answer got lost', () => {
  const addNisha = async () => {
    const { user } = renderApp({ path: `${world.event}/guests` });
    await user.click(await screen.findByRole('button', { name: 'Add guest' }));
    await user.type(screen.getByLabelText('First name'), 'Nisha');
    await user.click(dialog().getByRole('button', { name: 'Add guest' }));
    return user;
  };

  test.each([
    ['the connection breaks', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the gateway gives up', () => json(503, { message: 'Service Unavailable' })],
    ['the server breaks off', () => json(500, { error: { code: 'INTERNAL_ERROR', message: 'Something went wrong on the server.', details: [], requestId: 'r' } })],
  ])('%s after the guest was stored: nobody is told to try again blindly', async (_label, reply) => {
    server.answer(/POST .*\/guests$/, async (next) => {
      await next();
      return reply();
    });
    const user = await addNisha();
    expect(await screen.findByText(UNCERTAIN)).toBeInTheDocument();
    expect(screen.queryByText('The guest was not saved.')).not.toBeInTheDocument();
    // The list has been loaded again, so the planner can look.
    await user.click(dialog().getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Nisha' })).toBeInTheDocument();
  });

  test('a new family can be chosen, so that it is not created twice', async () => {
    server.answer(/POST .*\/families$/, async (next) => {
      await next();
      throw new TypeError('Failed to fetch');
    });
    const { user } = renderApp({ path: `${world.event}/guests` });
    await user.click(await screen.findByRole('button', { name: 'Add guest' }));
    await user.type(screen.getByLabelText('First name'), 'Nisha');
    await user.selectOptions(dialog().getByLabelText('Family'), 'New family…');
    await user.type(dialog().getByLabelText('Name of the new family'), 'Bhatt Family');
    await user.click(dialog().getByRole('button', { name: 'Add guest' }));
    expect(await screen.findByText(UNCERTAIN)).toBeInTheDocument();
    await user.selectOptions(dialog().getByLabelText('Family'), 'Bhatt Family');
    await user.click(dialog().getByRole('button', { name: 'Add guest' }));
    expect(await screen.findByText('Nisha was added.')).toBeInTheDocument();
    const { families } = await world.snapshot();
    const [bhatt, ...others] = families.filter(({ name }) => name === 'Bhatt Family');
    expect(others).toEqual([]);
    expect(await guestsNamed('Nisha')).toMatchObject([{ familyId: bhatt.id }]);
  });

  test('a guest who was moved is shown at the new seat', async () => {
    const { assignments } = await world.activatePlan();
    const bela = assignments.find((seat) => seat.guestId === world.id.guest('g2'));
    server.answer(/POST .*\/adjustments$/, async (next) => {
      await next();
      throw new TypeError('Failed to fetch');
    });
    const { user } = renderApp({ path: `${world.event}/seating?guest=${bela.guestId}` });
    await user.click(await screen.findByRole('button', { name: 'Move Bela Sharma' }));
    const free = dialog().getAllByRole('radio').find((radio) => !radio.disabled && /free$/.test(radio.closest('label').textContent));
    const seatNumber = free.closest('label').textContent.match(/^\d+/)[0];
    await user.click(free);
    await user.click(dialog().getByRole('button', { name: 'Move here' }));
    expect(await dialog().findByText(UNCERTAIN)).toBeInTheDocument();
    expect(await dialog().findByLabelText(`${seatNumber}. sits here now`)).toBeDisabled();
  });

  test('a refusal is certain', async () => {
    server.answer(/POST .*\/guests$/, () => json(422, { error: { code: 'INPUT_INVALID', message: 'The guest is not valid.', details: [], requestId: 'r' } }));
    await addNisha();
    expect(await screen.findByText('The guest was not saved.')).toBeInTheDocument();
    expect(screen.queryByText(UNCERTAIN)).not.toBeInTheDocument();
  });

  test('a new event can be found in the list', async () => {
    server.answer(/POST \/events$/, async (next) => {
      await next();
      throw new TypeError('Failed to fetch');
    });
    const { user } = renderApp();
    await user.click(await screen.findByRole('button', { name: 'New event' }));
    await user.type(screen.getByLabelText('Name'), 'Sangeet');
    await user.type(screen.getByLabelText('Date'), '2026-12-20');
    await user.click(screen.getByRole('button', { name: 'Create event' }));
    expect(await screen.findByText(UNCERTAIN)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('link', { name: /Sangeet/ })).toBeInTheDocument();
  });
});

test('a slow answer does not replace newer data', async () => {
  const { user } = renderApp({ path: `${world.event}/optimize` });
  await user.click(await screen.findByRole('button', { name: 'Find seats for 10 guests' }));
  // The numbers that are loaded when the job has ended come much later.
  let release;
  const released = new Promise((resolve) => (release = resolve));
  let isFirst = true;
  server.answer(/GET .*\/summary$/, async (next) => {
    const response = await next();
    if (isFirst) {
      isFirst = false;
      await released;
    }
    return response;
  });
  await screen.findByText('Valid: all 7 required rules are met');
  await user.click(screen.getByRole('link', { name: 'Guests' }));
  await user.click(await screen.findByRole('button', { name: 'Jaya' }));
  await user.click(dialog().getByRole('button', { name: 'Edit' }));
  await user.selectOptions(dialog().getByLabelText('RSVP'), 'DECLINED');
  await user.click(dialog().getByRole('button', { name: 'Save' }));
  const numbers = /^9 confirmed, 2 pending and 2 declined/;
  expect(await screen.findByText(numbers)).toBeInTheDocument();

  const summaries = () => server.calls.filter(({ path }) => path.endsWith('/summary')).length;
  const before = summaries();
  release();
  await waitFor(() => expect(summaries()).toBe(before + 1));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(screen.getByText(numbers)).toBeInTheDocument();
});

describe('somebody else has changed the event', () => {
  test('a table can be saved after a second look, and the other change is not lost', async () => {
    const { user } = renderApp({ path: `${world.event}/tables` });
    const open = await screen.findByRole('button', { name: 'Edit Table 3' });
    await world.must(200, 'PATCH', `${world.event}/tables/${world.id.table('t3')}`, { version: 1, capacity: 7 });
    const save = async () => {
      await user.selectOptions(dialog().getByLabelText(/^Zone/), 'WARM');
      await user.click(dialog().getByRole('button', { name: 'Save' }));
    };
    await user.click(open);
    await save();
    expect(await screen.findByText('The table was not saved.')).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: 'Edit Table 3' }));
    expect(dialog().getByLabelText('Seats')).toHaveValue(7);
    await save();
    expect(await screen.findByText('Table 3 was updated.')).toBeInTheDocument();
    expect((await world.snapshot()).tables.find(({ label }) => label === 'Table 3')).toMatchObject({ capacity: 7, zone: 'WARM' });
  });

  test('a table that was used in the meantime is deleted only after a new warning', async () => {
    const { user } = renderApp({ path: `${world.event}/tables` });
    await user.click(await screen.findByRole('button', { name: 'Delete Table 1' }));
    expect(dialog().getByText('Nobody sits at this table.')).toBeInTheDocument();
    await world.activatePlan();
    await user.click(dialog().getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('The table was not deleted.')).toBeInTheDocument();
    expect(await screen.findByText(/of the active plan sits? at this table/)).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Table 1 was deleted.')).toBeInTheDocument();
  });

  test('the answers of the other guests can be saved after one guest was deleted', async () => {
    const { user } = renderApp({ path: `${world.event}/rsvp` });
    for (const name of ['Lalit', 'Kiran Patel']) await user.click(within(await screen.findByRole('group', { name: `RSVP of ${name}` })).getByLabelText('Confirmed'));
    await world.must(204, 'DELETE', `${world.event}/guests/${world.id.guest('g12')}`);
    await user.click(screen.getByRole('button', { name: 'Save 2 answers' }));
    expect(await screen.findByText('No RSVP was saved.')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Save 1 answer' }));
    expect(await screen.findByText('1 RSVP saved.')).toBeInTheDocument();
    expect(await world.getGuest('g11')).toMatchObject({ rsvpStatus: 'CONFIRMED' });
  });

  test('a guest is moved in the plan that is active now', async () => {
    const { assignments } = await world.activatePlan();
    const bela = assignments.find((seat) => seat.guestId === world.id.guest('g2'));
    const { user } = renderApp({ path: `${world.event}/seating?guest=${bela.guestId}` });
    await user.click(await screen.findByRole('button', { name: 'Move Bela Sharma' }));
    const { plan } = await world.activatePlan();
    const free = dialog().getAllByRole('radio').find((radio) => !radio.disabled && /free$/.test(radio.closest('label').textContent));
    await user.click(free);
    await user.click(dialog().getByRole('button', { name: 'Move here' }));
    expect(await dialog().findByRole('alert')).toBeInTheDocument();
    await user.click(dialog().getByRole('button', { name: /^(Move here|Swap seats)$/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const active = await world.must(200, 'GET', `${world.event}/plans/active`);
    expect(active.plan).toMatchObject({ id: plan.id, version: plan.version + 1 });
  });

  test('a plan that was used and replaced can be chosen at the second attempt', async () => {
    const job = await world.runJob('optimize');
    const { user } = renderApp({ path: `${world.event}/plans/${job.resultPlanId}` });
    const use = await screen.findByRole('button', { name: 'Use this plan' });
    await world.must(200, 'POST', `${world.event}/plans/${job.resultPlanId}/activate`, {});
    await world.activatePlan();
    await user.click(use);
    expect(await screen.findByText('The plan was not activated.')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Go back to this plan' }));
    expect(await screen.findByText('This is the active plan')).toBeInTheDocument();
    expect((await world.getEvent()).activePlanId).toBe(job.resultPlanId);
  });

  test('the check of a plan brings the whole page up to date', async () => {
    await world.activatePlan();
    const { user } = renderApp({ path: world.event });
    const result = await screen.findByRole('link', { name: 'Result and explanations' });
    await world.setRsvp({ g12: 'CONFIRMED' });
    await user.click(result);
    await user.click(await screen.findByRole('button', { name: 'Check the plan again' }));
    await waitFor(() => expect(screen.queryByText(/has changed since this page was loaded/)).not.toBeInTheDocument());
    await user.click(screen.getByRole('link', { name: 'Overview' }));
    expect(tile('Confirmed')).toBe('11');
  });

  test('guests who were added elsewhere are known after an optimization that seats them', async () => {
    const { user } = renderApp({ path: `${world.event}/optimize` });
    const start = await screen.findByRole('button', { name: 'Find seats for 10 guests' });
    await world.must(201, 'POST', `${world.event}/guests`, { firstName: 'Zoya' });
    await user.click(start);
    await screen.findByText('11 of 11 confirmed guests seated.');
    await user.click(screen.getByRole('link', { name: 'Guests' }));
    await waitFor(() => expect(rows()).toHaveLength(14));
    expect(screen.getByRole('button', { name: 'Zoya' }).closest('tr')).toHaveTextContent(/Table \d · seat \d/);
  });
});

describe('an answer about older data', () => {
  const NO_PLAN = /It is proven that the required rules cannot all be met/;

  test('a proof that no plan is possible ends with the next change', async () => {
    await addElders(6);
    await world.runJob('optimize');
    const { user } = renderApp({ path: `${world.event}/optimize` });
    expect(await screen.findByText(NO_PLAN)).toBeInTheDocument();
    expect(screen.getByText('Seats at warm tables: 7 needed, 6 available, 1 missing.')).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Tables' }));
    await user.click(await screen.findByRole('button', { name: 'Add table' }));
    await user.selectOptions(dialog().getByLabelText(/^Zone/), 'WARM');
    await user.click(dialog().getByRole('button', { name: 'Add table' }));
    await screen.findByText('Table 04 was added.');
    await user.click(screen.getByRole('link', { name: 'Overview' }));
    expect(screen.getByText(/no plan is possible\. The event has changed since then\./)).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Optimize' }));
    expect(await screen.findByText('Earlier result: No plan is possible.')).toBeInTheDocument();
    expect(screen.queryByText(NO_PLAN)).not.toBeInTheDocument();
    expect(screen.queryByText(/7 needed/)).not.toBeInTheDocument();
  });

  test('a result without a data version counts as old', async () => {
    await addElders(6);
    await world.runJob('optimize');
    // Jobs that were stored before the data version was part of them.
    server.answer(/GET .*\/jobs\?/, async (next) => {
      const { jobs, ...page } = await (await next()).json();
      return json(200, { ...page, jobs: jobs.map(({ inputDataVersion: _inputDataVersion, ...job }) => job) });
    });
    renderApp({ path: `${world.event}/optimize` });
    expect(await screen.findByText('Earlier result: No plan is possible.')).toBeInTheDocument();
    expect(screen.queryByText(/7 needed/)).not.toBeInTheDocument();
  });

  test('a check is not shown next to a newer result that says the opposite', async () => {
    const { user } = renderApp({ path: `${world.event}/optimize` });
    await user.click(await screen.findByRole('button', { name: 'Check' }));
    expect(await screen.findByText('Nothing speaks against a plan')).toBeInTheDocument();
    await addElders(6);
    await user.click(screen.getByRole('button', { name: /^Find seats for/ }));
    expect(await screen.findByText(NO_PLAN)).toBeInTheDocument();
    expect(await screen.findByText('The event has changed since the last check.')).toBeInTheDocument();
    expect(screen.queryByText('Nothing speaks against a plan')).not.toBeInTheDocument();
  });

  test('a check that knows more than the page brings the page up to date', async () => {
    const { user } = renderApp({ path: `${world.event}/optimize` });
    const check = await screen.findByRole('button', { name: 'Check' });
    await addElders(6);
    await user.click(check);
    expect(await screen.findByText('No plan is possible with these tables')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Find seats for 16 guests' })).toBeInTheDocument();
    expect(screen.getByText('No plan is possible with these tables')).toBeInTheDocument();
  });

  test('a new check replaces every note of the one before', async () => {
    const late = { rsvpStatus: 'PENDING', requiresWarmSeating: true, requiresWheelchair: true };
    world = await createWorld({
      data: {
        guests: [
          { externalId: 'a', firstName: 'Aarav', rsvpStatus: 'CONFIRMED', preferredZone: 'WARM' },
          { externalId: 'b', firstName: 'Bela', rsvpStatus: 'CONFIRMED', preferredZone: 'WARM' },
          { externalId: 'c', firstName: 'Chitra', ...late },
          { externalId: 'd', firstName: 'Dev', ...late },
        ],
        tables: [{ externalId: 'w', label: 'Table 1', capacity: 1, zone: 'WARM', wheelchairSlots: 1 }, { externalId: 'n', label: 'Table 2', capacity: 1 }],
      },
    });
    server = connect(world);
    const { user } = renderApp({ path: `${world.event}/optimize` });
    await user.click(await screen.findByRole('button', { name: 'Check' }));
    expect(await screen.findAllByText(/^Pending /)).toHaveLength(3);

    const pending = (await world.snapshot()).guests.filter(({ rsvpStatus }) => rsvpStatus === 'PENDING');
    await world.must(200, 'POST', `${world.event}/guests/rsvp`, { updates: pending.map(({ id, version }) => ({ guestId: id, rsvpStatus: 'DECLINED', version })) });
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(screen.queryAllByText(/^Pending /)).toEqual([]), { timeout: 3000 });
    expect(screen.getByText(/^Total WARM demand/)).toBeInTheDocument();
  });
});

test('locked seats are named when they are the reason that no plan is possible', async () => {
  // Aarav has the only warm seat and is locked there. Without the lock, he could sit at the other table.
  world = await createWorld({
    data: {
      guests: [{ externalId: 'a', firstName: 'Aarav', rsvpStatus: 'CONFIRMED', preferredZone: 'WARM' }, { externalId: 'b', firstName: 'Bela', rsvpStatus: 'PENDING', requiresWarmSeating: true }],
      tables: [{ externalId: 'w', label: 'Table 1', capacity: 1, zone: 'WARM' }, { externalId: 'n', label: 'Table 2', capacity: 1 }],
    },
  });
  server = connect(world);
  const { plan, assignments } = await world.activatePlan();
  expect(assignments).toMatchObject([{ tableId: world.id.table('w') }]);
  await world.must(200, 'POST', `${world.event}/plans/${plan.id}/adjustments`, { type: 'TOGGLE_LOCK', guestId: world.id.guest('a'), isLocked: true, planVersion: plan.version });
  await world.setRsvp({ b: 'CONFIRMED' });

  const reason = 'The numbers leave out 1 locked seat and its guest. A plan may be possible if you unlock some seats.';
  const { user } = renderApp({ path: `${world.event}/optimize` });
  await user.click(await screen.findByRole('button', { name: 'Check' }));
  expect(await screen.findByText(reason)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Find seats for 2 guests' }));
  expect(await screen.findByText('Seats at warm tables: 1 needed, 0 available, 1 missing.')).toBeInTheDocument();
  expect(within(screen.getByRole('region', { name: 'Latest result' })).getByText(reason)).toBeInTheDocument();
});

test('a search that ended without a plan is no proof, and may have failed because of a lock', async () => {
  await world.activatePlan();
  const { guest: namesake } = await world.must(201, 'POST', `${world.event}/guests`, { firstName: 'Jaya' });
  // This outcome is too rare to be reached with a small event.
  server.answer(/GET .*\/jobs\?/, async (next) => {
    const { jobs: [job], ...page } = await (await next()).json();
    const { dataVersion } = await world.getEvent();
    const found = { ...job, status: 'NO_SOLUTION_FOUND', resultPlanId: null, inputDataVersion: dataVersion, feasibilityReport: { ...job.feasibilityReport, stats: { ...job.feasibilityReport.stats, lockedCount: 2 } }, diagnostics: { unplacedGuestIds: [world.id.guest('g10'), namesake.id] } };
    return json(200, { ...page, jobs: [found] });
  });
  renderApp({ path: `${world.event}/optimize` });
  const result = within(await screen.findByRole('region', { name: 'Latest result' }));
  expect(result.getByText('No plan was found.')).toBeInTheDocument();
  expect(result.getByText(/That does not prove that there is none\./)).toBeInTheDocument();
  expect(result.getByText('No seat was found for 2 guests:')).toBeInTheDocument();
  expect(result.getAllByText('Jaya')).toHaveLength(2);
  expect(result.getByText('A plan may be possible if you unlock some seats.')).toBeInTheDocument();
});

describe('tables that have changed since the plan was made', () => {
  const overview = async () => {
    renderApp({ path: world.event });
    await heading('Winter wedding');
    return Object.fromEntries(['Seated', 'Seated guests', 'Without a seat', 'Free seats'].map((label) => [label, Number(tile(label))]));
  };

  test('guests of a deleted table wait for a seat', async () => {
    const { assignments } = await world.activatePlan();
    const lost = assignments.filter((seat) => seat.tableId === world.id.table('t1')).length;
    expect(lost).toBeGreaterThan(0);
    await world.must(204, 'DELETE', `${world.event}/tables/${world.id.table('t1')}?force=true`);
    expect(await overview()).toEqual({ Seated: 10 - lost, 'Seated guests': 10 - lost, 'Without a seat': lost, 'Free seats': 12 - (10 - lost) });
    expect(screen.getByText(new RegExp(`^${lost} confirmed guests? ha(s|ve) no seat\\. Re-optimize`))).toBeInTheDocument();
  });

  test('so does a guest whose seat is gone, because the table is smaller now', async () => {
    const { assignments } = await world.activatePlan();
    const last = assignments.reduce((a, b) => (b.seatNumber > a.seatNumber ? b : a));
    const table = (await world.snapshot()).tables.find(({ id }) => id === last.tableId);
    const capacity = last.seatNumber - 1;
    await world.must(200, 'PATCH', `${world.event}/tables/${table.id}`, { version: 1, capacity, wheelchairSlots: Math.min(table.wheelchairSlots, capacity) });
    const lost = assignments.filter((seat) => seat.tableId === table.id && seat.seatNumber > capacity).length;
    expect(await overview()).toEqual({ Seated: 10 - lost, 'Seated guests': 10 - lost, 'Without a seat': lost, 'Free seats': 12 + capacity - (10 - lost) });
  });

  test('a wheelchair seat that is an ordinary seat now is not counted as a taken wheelchair seat', async () => {
    await world.activatePlan();
    await world.must(200, 'PATCH', `${world.event}/tables/${world.id.table('t1')}`, { version: 1, wheelchairSlots: 0 });
    await overview();
    const { assignments } = await world.must(200, 'GET', `${world.event}/plans/active`);
    const taken = assignments.filter((seat) => seat.tableId === world.id.table('t3') && seat.seatNumber === 1).length;
    expect(screen.getByRole('meter', { name: 'Wheelchair seats' }).closest('li')).toHaveTextContent(`${taken} of 1`);
  });
});

test('after a lost connection, the RSVP page still leads to the new plan', async () => {
  await world.activatePlan();
  await world.setRsvp({ g12: 'CONFIRMED' });
  let isOffline = true;
  server.answer(/GET .*\/jobs\/job_/, (next) => (isOffline ? json(403, { error: { code: 'FORBIDDEN', message: 'Not now.', details: null, requestId: 'r' } }) : next()));
  const { user } = renderApp({ path: `${world.event}/rsvp` });
  await user.click(await screen.findByRole('button', { name: 'Re-optimize the seating' }));
  await screen.findByText(/The state of the optimization is not known at the moment/);
  isOffline = false;
  await user.click(screen.getByRole('button', { name: 'Look again' }));
  expect(await screen.findByRole('heading', { name: '3. Review the new plan' })).toBeInTheDocument();
  expect(await screen.findByRole('button', { name: 'Use this plan' })).toBeInTheDocument();
});
