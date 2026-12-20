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

const drawings = () => screen.getAllByRole('img', { name: /seats taken$/ });
const seated = () => drawings().reduce((sum, drawing) => sum + Number(/: (\d+) of/.exec(drawing.getAttribute('aria-label'))[1]), 0);

describe('the optimization', () => {
  test('starts a job, follows it to its end and shows the answer of the backend', async () => {
    const { user } = renderApp({ path: `${world.event}/optimize` });
    await user.click(await screen.findByRole('button', { name: 'Find seats for 10 guests' }));
    expect(await screen.findByRole('status', { name: 'Optimization' })).toHaveTextContent('Full optimization is running on AWS Step Functions');
    expect(await screen.findByText('Valid: all 7 required rules are met')).toBeInTheDocument();
    expect(screen.getByText('10 of 10 confirmed guests seated.')).toBeInTheDocument();
    expect(screen.getByText('This is the active plan')).toBeInTheDocument();

    const { plan } = await world.must(200, 'GET', `${world.event}/plans/active`);
    expect(screen.getByText(plan.scoreBreakdown.total.toFixed(1))).toBeInTheDocument();
    const requests = server.calls.map(({ method, path }) => `${method} ${path}`);
    expect(requests.filter((request) => request === `POST ${world.event}/optimize`)).toHaveLength(1);
    expect(requests).toContain(`POST ${world.event}/plans/${plan.id}/validate`);
    const polls = requests.filter((request) => request.includes('/jobs/')).length;
    await new Promise((resolve) => setTimeout(resolve, 2000));
    expect(server.calls.filter(({ path }) => path.includes('/jobs/'))).toHaveLength(polls);
  });

  test('a job that is running already is followed after a reload', async () => {
    const job = await world.runJob('optimize', { activateOnSuccess: true });
    let polls = 0;
    server.answer(/GET .*\/jobs\?/, async (next) => {
      const body = await (await next()).json();
      return json(200, { ...body, jobs: [{ ...body.jobs[0], status: 'RUNNING', resultPlanId: null }] });
    });
    server.answer(/GET .*\/jobs\/job_/, async (next) => ((polls += 1) === 1 ? json(200, { job: { ...job, status: 'VERIFYING', resultPlanId: null } }) : next()));
    renderApp({ path: `${world.event}/optimize` });
    expect(await screen.findByRole('status', { name: 'Optimization' })).toHaveTextContent(/Optimiz|Comput|Search|seat/i);
    expect(await screen.findByText('This is the active plan')).toBeInTheDocument();
    expect(polls).toBe(2);
  });

  test('an impossible event is explained with the numbers of the backend', async () => {
    for (const n of [1, 2, 3, 4, 5, 6]) await world.must(201, 'POST', `${world.event}/guests`, { firstName: `Elder ${n}`, rsvpStatus: 'CONFIRMED', requiresWarmSeating: true });
    const { user } = renderApp({ path: `${world.event}/optimize` });
    await user.click(await screen.findByRole('button', { name: 'Check' }));
    expect(await screen.findByText('No plan is possible with these tables')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Find seats for/ }));
    expect(await screen.findByText(/It is proven that the required rules cannot all be met/)).toBeInTheDocument();
    expect(screen.getByText('Seats at warm tables: 7 needed, 6 available, 1 missing.')).toBeInTheDocument();
    expect(screen.queryByText(/^Valid/)).not.toBeInTheDocument();
  });

  test('a missing wheelchair seat is shown as that, not as a missing warm seat', async () => {
    const needsWheelchair = { rsvpStatus: 'CONFIRMED', requiresWheelchair: true };
    world = await createWorld({ data: { guests: [{ externalId: 'a', firstName: 'Aarav', ...needsWheelchair }, { externalId: 'p', firstName: 'Priya', ...needsWheelchair }], tables: [{ externalId: 't', label: 'Table 1', capacity: 10, wheelchairSlots: 1 }] } });
    server = connect(world);
    const { user } = renderApp({ path: `${world.event}/optimize` });
    await user.click(await screen.findByRole('button', { name: 'Check' }));
    expect(await screen.findByText('No plan is possible with these tables')).toBeInTheDocument();
    const row = (label) => screen.getByText(label).closest('li');
    expect(row('Wheelchair seats')).toHaveTextContent('2 needed, 1 there');
    expect(row('Wheelchair seats at warm tables')).toHaveTextContent('0 needed, 0 there');
    expect(row('Seats at warm tables, with wheelchair users who only fit there')).toHaveTextContent('0 needed, 0 there');
    expect(screen.getAllByLabelText('Not enough')).toHaveLength(1);
  });

  test('a lost connection is admitted, and the app can look again', async () => {
    let isOffline = true;
    server.answer(/GET .*\/jobs\/job_/, (next) => (isOffline ? json(403, { error: { code: 'FORBIDDEN', message: 'Not now.', details: null, requestId: 'r' } }) : next()));
    const { user } = renderApp({ path: `${world.event}/optimize` });
    await user.click(await screen.findByRole('button', { name: 'Find seats for 10 guests' }));
    expect(await screen.findByText(/The state of the optimization is not known at the moment/)).toBeInTheDocument();
    isOffline = false;
    await user.click(screen.getByRole('button', { name: 'Look again' }));
    expect(await screen.findByText('Valid: all 7 required rules are met')).toBeInTheDocument();
  });
});

describe('late RSVPs', () => {
  test('a family confirms, the plan is adjusted, reviewed and used', async () => {
    const before = await world.activatePlan();
    const { user } = renderApp({ path: `${world.event}/rsvp` });
    await heading('Late RSVPs');
    const patel = within(screen.getByRole('heading', { name: 'Patel' }).closest('li'));
    await user.click(within(patel.getByRole('group', { name: 'RSVP of Kiran Patel' })).getByLabelText('Confirmed'));
    await user.click(within(patel.getByRole('group', { name: 'RSVP of Esha Patel' })).getByLabelText('Declined'));
    expect(screen.getByRole('button', { name: 'Re-optimize the seating' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Save 2 answers' }));
    expect(await screen.findByText('1 guest to seat, 1 seat to free.')).toBeInTheDocument();
    expect(server.calls.filter(({ method, path }) => method === 'POST' && path.endsWith('/guests/rsvp'))).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Re-optimize the seating' }));
    expect(await screen.findByRole('heading', { name: 'What changed' })).toBeInTheDocument();
    const { plans } = await world.must(200, 'GET', `${world.event}/plans`);
    const { summary } = await world.must(200, 'GET', `${world.event}/plans/${plans[0].id}/diff`);
    expect([tile('Same seat'), tile('Same table, other seat'), tile('Other table'), tile('New in the plan'), tile('Left the plan')]).toEqual([summary.unchanged, summary.reseated, summary.moved, summary.added, summary.removed].map(String));
    expect([summary.added, summary.removed]).toEqual([1, 1]);
    expect((await world.getEvent()).activePlanId).toBe(before.plan.id);

    await user.click(screen.getByRole('button', { name: 'Use this plan' }));
    expect(await screen.findByText('This is the active plan')).toBeInTheDocument();
    expect((await world.getEvent()).activePlanId).toBe(plans[0].id);
  });

  test('somebody else was faster: nothing is saved, the list is loaded again and the choice stays', async () => {
    const { user } = renderApp({ path: `${world.event}/rsvp` });
    const choose = async () => user.click(within(await screen.findByRole('group', { name: 'RSVP of Lalit' })).getByLabelText('Confirmed'));
    await choose();
    const guest = await world.getGuest('g12');
    await world.must(200, 'PATCH', `${world.event}/guests/${guest.id}`, { version: guest.version, dietaryNotes: 'Vegan' });
    await user.click(screen.getByRole('button', { name: 'Save 1 answer' }));
    expect(await screen.findByText(/Somebody changed one of these guests/)).toBeInTheDocument();
    expect((await world.getGuest('g12')).rsvpStatus).toBe('PENDING');
    await user.click(screen.getByRole('button', { name: 'Save 1 answer' }));
    expect(await screen.findByText('1 RSVP saved.')).toBeInTheDocument();
    expect(await world.getGuest('g12')).toMatchObject({ rsvpStatus: 'CONFIRMED', dietaryNotes: 'Vegan' });
  });

  test('an outdated plan is used only after a second decision, and only if it is valid', async () => {
    await world.activatePlan();
    const job = await world.runJob('reoptimize', { mode: 'INCREMENTAL' });
    const guest = await world.getGuest('g3');
    await world.must(200, 'PATCH', `${world.event}/guests/${guest.id}`, { version: guest.version, preferredZone: 'NEUTRAL' });
    const { user } = renderApp({ path: `${world.event}/plans/${job.resultPlanId}` });
    await user.click(await screen.findByRole('button', { name: 'Use this plan' }));
    expect(await screen.findByText('The event has changed since this plan was computed')).toBeInTheDocument();
    expect((await world.getEvent()).activePlanId).not.toBe(job.resultPlanId);
    await user.click(screen.getByRole('button', { name: 'Use it anyway' }));
    expect(await screen.findByText('This is the active plan')).toBeInTheDocument();
  });

  test('an outdated plan that breaks a rule is shown as not valid and cannot be used', async () => {
    const { plan } = await world.activatePlan();
    const job = await world.runJob('optimize');
    await world.setRsvp({ g12: 'CONFIRMED' });
    const { user } = renderApp({ path: `${world.event}/plans/${job.resultPlanId}` });
    expect(await screen.findByText(/^Not valid with the current data: 1 violation/)).toBeInTheDocument();
    expect(screen.getByText('Confirmed guest "Lalit" has no seat assignment.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use this plan' }));
    expect(await screen.findByText('The plan was not activated.')).toBeInTheDocument();
    expect(screen.getAllByText('Confirmed guest "Lalit" has no seat assignment.')).toHaveLength(2);
    expect(screen.queryByText(/gst_|tbl_/)).not.toBeInTheDocument();
    expect((await world.getEvent()).activePlanId).toBe(plan.id);
  });
});

describe('the seating plan', () => {
  test('draws every guest, finds one, and shows the reasons', async () => {
    const { assignments } = await world.activatePlan();
    const { user } = renderApp({ path: `${world.event}/seating` });
    await heading('Seating plan');
    expect([drawings().length, seated()]).toEqual([3, 10]);
    await user.type(screen.getByLabelText('Find a guest or family'), 'asha');
    expect(screen.getByText('1 guest found, 1 with a seat')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Table 1/ }));
    const panel = within(screen.getByRole('region', { name: 'Table 1' }));
    const asha = assignments.find((seat) => seat.guestId === world.id.guest('g1'));
    expect(asha.tableId).toBe(world.id.table('t1'));
    expect(panel.getByText(/Asha Sharma/)).toBeInTheDocument();
    expect(asha.explanationSummary).not.toBe('');
    expect(panel.getAllByText(asha.explanationSummary).length).toBeGreaterThan(0);
  });

  test('a locked seat is stored by the backend', async () => {
    const { assignments } = await world.activatePlan();
    const { user } = renderApp({ path: `${world.event}/seating?guest=${world.id.guest('g1')}` });
    await user.click(await screen.findByRole('button', { name: 'Lock the seat of Asha Sharma' }));
    expect(await screen.findByRole('button', { name: 'Unlock the seat of Asha Sharma' })).toBeInTheDocument();
    const active = await world.must(200, 'GET', `${world.event}/plans/active`);
    expect(active.assignments.filter((seat) => seat.isLocked).map((seat) => seat.guestId)).toEqual([world.id.guest('g1')]);
    expect(active.assignments).toHaveLength(assignments.length);
  });

  test('two guests swap their seats, and the history says so', async () => {
    const { assignments } = await world.activatePlan();
    const seatOf = (list, guestId) => list.find((seat) => seat.guestId === guestId);
    const bela = seatOf(assignments, world.id.guest('g2'));
    const { user } = renderApp({ path: `${world.event}/seating?guest=${bela.guestId}` });
    await user.click(await screen.findByRole('button', { name: 'Move Bela Sharma' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Move Bela Sharma' }));
    const seatNumberOf = (radio) => Number.parseInt(radio.closest('label').textContent, 10);
    const other = assignments.find((seat) => seat.tableId === bela.tableId && seat.slotType === bela.slotType && seat !== bela);
    await user.click(dialog.getAllByRole('radio').find((radio) => seatNumberOf(radio) === other.seatNumber));
    expect(dialog.queryByText('This change would break a rule')).not.toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Swap seats' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const after = (await world.must(200, 'GET', `${world.event}/plans/active`)).assignments;
    expect([seatOf(after, bela.guestId).seatNumber, seatOf(after, other.guestId).seatNumber]).toEqual([other.seatNumber, bela.seatNumber]);
    await user.click(screen.getByRole('link', { name: 'History' }));
    expect(await screen.findAllByText('Guests swapped by hand')).toHaveLength(1);
  });

  test('a move that breaks a rule is refused, and the plan stays', async () => {
    const before = await world.activatePlan();
    const { user } = renderApp({ path: `${world.event}/seating?guest=${world.id.guest('g1')}` });
    await user.click(await screen.findByRole('button', { name: 'Move Asha Sharma' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Move Asha Sharma' }));
    const choices = within(dialog.getByLabelText('Table')).getAllByRole('option').map((option) => option.textContent);
    expect(choices.some((text) => /Table 2/.test(text))).toBe(true);
    await user.selectOptions(dialog.getByLabelText('Table'), world.id.table('t2'));
    await user.click(dialog.getAllByRole('radio')[0]);
    expect(await dialog.findByText('This change would break a rule')).toBeInTheDocument();
    expect(dialog.getAllByText(/"Asha Sharma"/).length).toBeGreaterThan(0);
    // That was only a preview. The backend decides.
    await user.click(dialog.getByRole('button', { name: /^(Swap seats|Move here)$/ }));
    expect(await dialog.findByText('The guest was not moved.')).toBeInTheDocument();
    expect(dialog.getAllByText(/"Asha Sharma"/).length).toBeGreaterThan(0);
    expect(dialog.queryByText(/gst_|tbl_/)).not.toBeInTheDocument();
    expect(server.calls.at(-1)).toMatchObject({ method: 'POST', status: 422 });
    expect((await world.must(200, 'GET', `${world.event}/plans/active`)).assignments).toEqual(before.assignments);
  });
});

test('the history lists plans and changes, and an earlier plan can be used again', async () => {
  const { plan: first } = await world.activatePlan();
  await world.activatePlan();
  const { user } = renderApp({ path: `${world.event}/history` });
  expect(await screen.findByRole('link', { name: /Plan 1.*Earlier plan/ })).toBeInTheDocument();
  expect(await screen.findAllByText('Plan activated')).toHaveLength(2);
  await user.click(screen.getByRole('link', { name: /Plan 1/ }));
  await user.click(await screen.findByRole('button', { name: 'Go back to this plan' }));
  await screen.findByText('This is the active plan');
  await waitFor(async () => expect((await world.getEvent()).activePlanId).toBe(first.id));
});
