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

const rows = () => screen.getAllByRole('row').slice(1);

describe('the overview', () => {
  test('shows the numbers of the backend and the next step', async () => {
    renderApp({ path: world.event });
    await heading('Winter wedding');
    expect(Object.fromEntries(['Guests', 'Confirmed', 'Pending', 'Declined', 'Tables', 'Seated', 'Without a seat', 'Free seats'].map((label) => [label, tile(label)]))).toEqual({
      Guests: '13', Confirmed: '10', Pending: '2', Declined: '1', Tables: '3', Seated: '0', 'Without a seat': '10', 'Free seats': '18',
    });
    expect(screen.getByText('No seating plan yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Find seats' })).toHaveAttribute('href', `${world.event}/optimize`);
  });

  test('calls a plan up to date only until the guest list changes', async () => {
    await world.activatePlan();
    const first = renderApp({ path: world.event });
    expect(await screen.findByText('The seating plan is up to date')).toBeInTheDocument();
    expect(screen.getByText('All met')).toBeInTheDocument();
    expect(tile('Seated')).toBe('10');

    await world.setRsvp({ g5: 'DECLINED', g12: 'CONFIRMED' });
    await first.user.click(screen.getAllByRole('link', { name: 'All events' })[0]);
    await first.user.click(await screen.findByRole('link', { name: /Winter wedding/ }));
    expect(await screen.findByText('The plan is older than the guest list')).toBeInTheDocument();
    expect(screen.getByText('1 confirmed guest has no seat, and 1 seat is held for guests who are not coming. Re-optimize to update the plan.')).toBeInTheDocument();
    expect(screen.getByText('Verified for older data')).toBeInTheDocument();
    expect(screen.queryByText('All met')).not.toBeInTheDocument();
    // The guest who has declined still has a seat in the plan, but does not count as seated.
    expect(['Confirmed', 'Seated', 'Seated guests', 'Without a seat'].map(tile)).toEqual(['10', '9', '9', '1']);
    await first.user.click(screen.getByRole('link', { name: /Result and explanations/ }));
    expect(await screen.findByText(/^9 of 10 confirmed guests seated\./)).toBeInTheDocument();
    await first.user.click(screen.getByRole('link', { name: 'Seating plan' }));
    expect(await screen.findByText(/^9 guests at 3 tables, 8 free seats\./)).toBeInTheDocument();
  });

  test('a new event can be filled with the sample wedding', async () => {
    const { user } = renderApp();
    await user.click(await screen.findByRole('button', { name: 'New event' }));
    await user.type(screen.getByLabelText('Name'), 'Sample');
    await user.type(screen.getByLabelText('Date'), '2026-12-20');
    await user.click(screen.getByRole('button', { name: 'Create event' }));
    await heading('Sample');
    await user.click(screen.getByRole('button', { name: 'Load the sample wedding' }));
    await screen.findByText('No seating plan yet');
    expect([tile('Confirmed'), tile('Pending'), tile('Declined'), tile('Tables')]).toEqual(['400', '24', '16', '48']);
  });

  test('a file can be imported, and a broken one explains itself', async () => {
    world = await createWorld({ data: null });
    server = connect(world);
    const { user } = renderApp({ path: world.event });
    const input = await screen.findByLabelText('Import file');
    await user.upload(input, new File(['{'], 'guests.json', { type: 'application/json' }));
    expect(await screen.findByText('This file is not valid JSON.')).toBeInTheDocument();
    const document = { tables: [{ externalId: 't', label: 'Table 1', capacity: 8 }], guests: [{ externalId: 'a', firstName: 'Asha', rsvpStatus: 'CONFIRMED' }] };
    await user.upload(input, new File([JSON.stringify(document)], 'guests.json', { type: 'application/json' }));
    await waitFor(() => expect(tile('Confirmed')).toBe('1'));
  });
});

test('every event is listed, although the backend sends at most 100 at once', async () => {
  for (let n = 1; n <= 104; n++) await world.must(201, 'POST', '/events', { name: `Event ${n}`, eventDate: '2026-12-20' });
  renderApp();
  await heading('Your events');
  expect(await screen.findByRole('link', { name: /Winter wedding/ })).toBeInTheDocument();
  expect(screen.getAllByRole('listitem')).toHaveLength(105);
});

describe('an answer that does not come', () => {
  test('an event that does not exist', async () => {
    renderApp({ path: '/events/evt_unknown' });
    expect(await screen.findByText('The event could not be loaded.')).toBeInTheDocument();
  });

  test('a server error is shown, and trying again helps', async () => {
    let isBroken = true;
    server.answer(/GET .*\/summary$/, (next) => (isBroken ? json(500, { error: { code: 'INTERNAL', message: 'Something went wrong.', details: null, requestId: 'r' } }) : next()));
    const { user } = renderApp({ path: world.event });
    expect(await screen.findByText('The event could not be loaded.')).toBeInTheDocument();
    isBroken = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await heading('Winter wedding');
  });
});

describe('the guests', () => {
  test('can be searched, filtered and opened', async () => {
    await world.activatePlan();
    const { user } = renderApp({ path: `${world.event}/guests` });
    await heading('Guests');
    expect(rows()).toHaveLength(13);
    await user.selectOptions(screen.getByLabelText('RSVP'), 'PENDING');
    expect(rows().map((row) => row.textContent)).toEqual([expect.stringContaining('Kiran Patel'), expect.stringContaining('Lalit')]);
    await user.selectOptions(screen.getByLabelText('RSVP'), '');
    await user.selectOptions(screen.getByLabelText('Needs'), 'WHEELCHAIR');
    expect(rows()).toHaveLength(1);
    await user.selectOptions(screen.getByLabelText('Needs'), '');
    await user.type(screen.getByLabelText('Search by name or family'), 'sharma bela');
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent(/Confirmed.*Table \d · seat \d/);
    await user.click(screen.getByRole('button', { name: /Bela Sharma/ }));
    expect(within(await screen.findByRole('dialog', { name: 'Bela Sharma' })).getByText(/Esha Patel/)).toBeInTheDocument();
    await user.keyboard('{Escape}');
  });

  test('a filter that fits nobody offers a way back', async () => {
    const { user } = renderApp({ path: `${world.event}/guests?search=nobody` });
    expect(await screen.findByText('No guest fits these filters')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear the filters' }));
    expect(rows()).toHaveLength(13);
  });

  test('a filter that does not exist shows everybody', async () => {
    renderApp({ path: `${world.event}/guests?need=SOMETHING&sort=SOMETHING` });
    await heading('Guests');
    expect(rows()).toHaveLength(13);
  });

  test('a guest can be added', async () => {
    const { user } = renderApp({ path: `${world.event}/guests` });
    await user.click(await screen.findByRole('button', { name: 'Add guest' }));
    const form = within(screen.getByRole('dialog', { name: 'Add a guest' }));
    await user.type(form.getByLabelText('First name'), 'Nisha');
    await user.selectOptions(form.getByLabelText('Family'), world.id.family('patel'));
    await user.click(form.getByLabelText(/Needs a warm table/));
    await user.click(form.getByRole('button', { name: /Add|Save/ }));
    await waitFor(() => expect(rows()).toHaveLength(14));
    expect((await world.snapshot()).guests.find((guest) => guest.firstName === 'Nisha')).toMatchObject({ familyId: world.id.family('patel'), requiresWarmSeating: true, requiresWheelchair: false });
  });
});

test('a guest can be changed and deleted', async () => {
  const { user } = renderApp({ path: `${world.event}/guests?search=jaya` });
  await user.click(await screen.findByRole('button', { name: /Jaya/ }));
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  const form = within(await screen.findByRole('dialog', { name: 'Edit Jaya' }));
  await user.type(form.getByLabelText('Last name'), 'Mehta');
  await user.selectOptions(form.getByLabelText('RSVP'), 'DECLINED');
  await user.click(form.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(rows()[0]).toHaveTextContent(/Jaya Mehta.*Declined/));
  const stored = async () => (await world.snapshot()).guests.find((guest) => guest.id === world.id.guest('g10'));
  expect(await stored()).toMatchObject({ lastName: 'Mehta', rsvpStatus: 'DECLINED' });
  if (!screen.queryByRole('dialog')) await user.click(screen.getByRole('button', { name: /Jaya Mehta/ }));
  await user.click(screen.getByRole('button', { name: 'Delete' }));
  expect(await stored()).toBeDefined();
  await user.click(within(screen.getByRole('alert')).getByRole('button', { name: /^Delete/ }));
  expect(await screen.findByText('No guest fits these filters')).toBeInTheDocument();
  expect(await stored()).toBeUndefined();
});

test('the need for warmth can be taken away from a wheelchair user, and the form shows what is stored', async () => {
  const { user } = renderApp({ path: `${world.event}/guests` });
  const openForm = async () => {
    await user.click(await screen.findByRole('button', { name: /Asha Sharma/ }));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    return { wheelchair: await screen.findByRole('checkbox', { name: /wheelchair seat/ }), warm: screen.getByRole('checkbox', { name: /warm table/ }) };
  };
  const { wheelchair, warm } = await openForm();
  expect([wheelchair.checked, warm.checked]).toEqual([true, true]);
  await user.click(warm);
  await user.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText('Asha Sharma was updated.');
  expect(await world.getGuest('g1')).toMatchObject({ requiresWheelchair: true, requiresWarmSeating: false, version: 2 });
});

test('friends with a priority and conflicts with a note can be added and removed', async () => {
  const { user } = renderApp({ path: `${world.event}/guests?search=jaya` });
  await user.click(await screen.findByRole('button', { name: /Jaya/ }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Jaya' }));
  await user.type(dialog.getByLabelText(/^Notes/), 'Old quarrel');
  await user.type(dialog.getByLabelText('Name of the other guest'), 'hari');
  await user.click(dialog.getByRole('button', { name: /^Hari/ }));
  expect(await dialog.findByText('Old quarrel')).toBeInTheDocument();
  await user.click(dialog.getByLabelText('Seat together'));
  await user.selectOptions(dialog.getByLabelText('Priority'), '3');
  await user.type(dialog.getByLabelText('Name of the other guest'), 'indu');
  await user.click(dialog.getByRole('button', { name: /^Indu/ }));
  expect(await dialog.findByText('(very high priority)')).toBeInTheDocument();
  const own = async () => (await world.snapshot()).relationships.filter((r) => [r.guestIdA, r.guestIdB].includes(world.id.guest('g10'))).map(({ type, priority, notes }) => [type, priority, notes]);
  expect((await own()).sort()).toEqual([['CONFLICT', null, 'Old quarrel'], ['FRIEND', 3, '']]);
  await user.click(dialog.getByRole('button', { name: 'Remove the relationship with Hari' }));
  await waitFor(() => expect(dialog.queryByText('Old quarrel')).not.toBeInTheDocument());
  expect(await own()).toHaveLength(1);
});

test('the event can be changed', async () => {
  const { user } = renderApp({ path: world.event });
  await user.click(await screen.findByRole('button', { name: 'Edit event' }));
  await user.clear(screen.getByLabelText('Name'));
  await user.type(screen.getByLabelText('Name'), 'Spring wedding');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  await heading('Spring wedding');
  expect(await world.getEvent()).toMatchObject({ name: 'Spring wedding', eventDate: '2026-12-20' });
});

describe('a family', () => {
  const openFamily = async () => {
    const { user } = renderApp({ path: `${world.event}/guests?familyId=${world.id.family('patel')}` });
    await user.click(await screen.findByRole('button', { name: 'Edit family' }));
    return user;
  };

  test('can be renamed', async () => {
    const user = await openFamily();
    await user.clear(screen.getByLabelText('Name of the family'));
    await user.type(screen.getByLabelText('Name of the family'), 'Patel of Surat');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(rows()[0]).toHaveTextContent('Patel of Surat');
  });

  test('can be deleted, and its guests stay', async () => {
    const user = await openFamily();
    await user.click(screen.getByRole('button', { name: 'Delete the family' }));
    await waitFor(() => expect(rows()).toHaveLength(13));
    const { families, guests } = await world.snapshot();
    expect(families.map(({ name }) => name)).toEqual(['Sharma']);
    expect(guests.find((guest) => guest.firstName === 'Esha').familyId).toBeNull();
  });
});

describe('the tables', () => {
  test('show capacity, zone and wheelchair seats, and can be added', async () => {
    await world.activatePlan();
    const { user } = renderApp({ path: `${world.event}/tables` });
    await heading('Tables');
    expect([tile('Warm tables'), tile('Neutral tables'), tile('Draughty tables'), tile('Wheelchair seats')]).toEqual(['1', '1', '1', '3']);
    const taken = screen.getAllByRole('meter').map((meter) => Number(meter.getAttribute('aria-valuenow')));
    expect(taken.reduce((a, b) => a + b)).toBe(10);
    await user.click(screen.getByRole('button', { name: 'Add table' }));
    const form = within(screen.getByRole('dialog', { name: 'Add a table' }));
    await user.type(form.getByLabelText('Name'), 'Table 4');
    await user.click(form.getByRole('button', { name: /Add|Save/ }));
    await waitFor(() => expect(screen.getAllByRole('meter')).toHaveLength(4));
  });

  test('a table with guests is deleted only after a clear warning of the backend', async () => {
    await world.activatePlan();
    const { user } = renderApp({ path: `${world.event}/tables` });
    await user.click(await screen.findByRole('button', { name: 'Delete Table 1' }));
    expect(screen.getByRole('dialog', { name: 'Delete Table 1?' })).toBeInTheDocument();
    expect((await world.snapshot()).tables).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.getAllByRole('meter')).toHaveLength(2));
    expect((await world.snapshot()).tables.map(({ label }) => label).sort()).toEqual(['Table 2', 'Table 3']);
  });

  test('a table can be changed', async () => {
    const { user } = renderApp({ path: `${world.event}/tables` });
    await user.click(await screen.findByRole('button', { name: 'Edit Table 3' }));
    const form = within(screen.getByRole('dialog', { name: 'Edit Table 3' }));
    await user.selectOptions(form.getByLabelText(/^Zone/), 'WARM');
    await user.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(tile('Warm tables')).toBe('2'));
    expect((await world.snapshot()).tables.find(({ label }) => label === 'Table 3').zone).toBe('WARM');
  });
});
