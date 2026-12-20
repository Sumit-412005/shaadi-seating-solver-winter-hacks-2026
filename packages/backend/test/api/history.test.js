/** The history of an event (`FR-12`, `AC-15`). */
import { describe, expect, test } from 'vitest';
import { WEDDING, createWorld, freeSeat, importId } from '../helpers/backend.js';

describe('history', () => {
  test('AC-15: generation, activation, RSVP changes, imports and adjustments write exactly one entry each', async () => {
    const { must, event, id, setRsvp, runJob, history, getGuest } = await createWorld();
    const seen = new Set((await history()).map((entry) => entry.id));
    expect(seen.size).toBe(1); // The import of the fixture.

    /** Run an operation and return the entries it has written. */
    async function entriesOf(operation) {
      await operation();
      const added = (await history()).filter((entry) => !seen.has(entry.id));
      for (const entry of added) seen.add(entry.id);
      return added;
    }
    const one = async (action, operation) => {
      const entries = await entriesOf(operation);
      expect(entries.map((entry) => entry.action)).toEqual([action]);
      expect(entries[0]).toMatchObject({ summary: expect.stringMatching(/^[A-Z].*\.$/), createdAt: expect.any(String) });
      return entries[0];
    };

    let planId;
    const entry = await one('PLAN_GENERATED', async () => void ({ resultPlanId: planId } = await runJob('optimize')));
    expect(entry).toMatchObject({ planId, actorId: 'SYSTEM_OPTIMIZER', details: { requestedBy: 'planner', mode: 'FULL', parentPlanId: null } });
    await one('PLAN_ACTIVATED', () => must(200, 'POST', `${event}/plans/${planId}/activate`, {}));

    const batch = await one('RSVP_UPDATED', () => setRsvp({ g12: 'CONFIRMED', g9: 'DECLINED', g10: 'DECLINED' }));
    expect(batch.summary).toBe('RSVP changed for 3 guests: 1 confirmed, 2 declined.');
    expect(batch.details.changes).toHaveLength(3);
    const single = await one('RSVP_UPDATED', async () => must(200, 'PATCH', `${event}/guests/${id.guest('g11')}`, { version: (await getGuest('g11')).version, rsvpStatus: 'CONFIRMED' }));
    expect(single).toMatchObject({ summary: 'RSVP changed for 1 guest: 1 confirmed.', details: { changes: [{ guestId: id.guest('g11'), from: 'PENDING', to: 'CONFIRMED' }] } });
    await one('DATA_IMPORTED', () => must(200, 'POST', `${event}/import`, { importId: importId(2), guests: [{ externalId: 'late', firstName: 'Late', rsvpStatus: 'DECLINED' }] }));

    const both = await entriesOf(async () => void ({ resultPlanId: planId } = await runJob('reoptimize', { activateOnSuccess: true })));
    expect(both.map((e) => e.action)).toEqual(['PLAN_ACTIVATED', 'PLAN_REOPTIMIZED']);
    expect(both[0].actorId).toBe('SYSTEM_OPTIMIZER');

    const { plan, assignments } = await must(200, 'GET', `${event}/plans/active`);
    const adjust = (body, planVersion) => must(200, 'POST', `${event}/plans/${plan.id}/adjustments`, { ...body, planVersion });
    // g8 and g12 have no needs and no conflicts, so every free seat is right for them.
    const guestId = id.guest('g12');
    await one('MANUAL_MOVE', () => adjust({ type: 'MOVE', guestId, ...freeSeat(assignments, ['t1', 't2', 't3'].map(id.table)) }, 1));
    await one('MANUAL_SWAP', () => adjust({ type: 'SWAP', guestIdA: guestId, guestIdB: id.guest('g8') }, 2));
    await one('SEAT_LOCK_TOGGLED', () => adjust({ type: 'TOGGLE_LOCK', guestId }, 3));
  });

  test('changes of the seating data without a fixed kind, and requests without an effect, write none', async () => {
    const { must, call, event, id, history } = await createWorld();
    const entries = await history();
    await must(200, 'PATCH', `${event}/guests/${id.guest('g1')}`, { version: 1, lastName: 'Rao' });
    await must(200, 'PATCH', `${event}/guests/${id.guest('g2')}`, { version: 1, rsvpStatus: 'CONFIRMED' });
    await must(200, 'PATCH', event, { version: 1, venueName: 'Snow Palace' });
    await must(200, 'POST', `${event}/import`, { importId: importId(1), ...WEDDING });
    expect((await call('POST', `${event}/guests/rsvp`, { updates: [{ guestId: id.guest('g1'), rsvpStatus: 'DECLINED', version: 99 }] })).status).toBe(409);
    expect(await history()).toEqual(entries);
  });

  test('holds no names and no notes, because entries outlive the guests they are about', async () => {
    const { setRsvp, activatePlan, history } = await createWorld();
    await activatePlan();
    await setRsvp({ g1: 'DECLINED', g12: 'CONFIRMED' });
    await activatePlan('reoptimize');
    const text = JSON.stringify(await history());
    for (const { firstName, dietaryNotes } of WEDDING.guests) {
      expect(text).not.toContain(firstName);
      if (dietaryNotes) expect(text).not.toContain(dietaryNotes);
    }
  });

  test('is listed newest first, in pages, also when entries are written within one millisecond', async () => {
    const { must, event, setRsvp, activatePlan } = await createWorld();
    await activatePlan();
    for (const status of ['CONFIRMED', 'DECLINED', 'PENDING', 'CONFIRMED', 'DECLINED']) await setRsvp({ g12: status });
    const all = (await must(200, 'GET', `${event}/history`)).entries;
    expect(all).toHaveLength(8);
    expect(all.map((e) => e.createdAt)).toEqual(all.map((e) => e.createdAt).sort().reverse());
    const pages = [];
    for (let cursor = ''; cursor !== null; ) {
      const page = await must(200, 'GET', `${event}/history?limit=3${cursor && `&cursor=${encodeURIComponent(cursor)}`}`);
      pages.push(...page.entries);
      cursor = page.nextCursor;
    }
    expect(pages).toEqual(all);
  });
});
