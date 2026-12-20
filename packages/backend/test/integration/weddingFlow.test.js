/**
 * The whole work of a planner, from an empty event to a late change, through the HTTP API only. It runs on
 * the in-memory table and on the DynamoDB adapter with the real AWS SDK client. The endpoint behind that
 * client is a test double, not DynamoDB.
 */
import { createDynamoTable, createInMemoryTable } from '@shaadi/persistence';
import { validatePlan } from '@shaadi/validator';
import { describe, expect, test } from 'vitest';
import { expectExplained } from '../../../optimizer/test/helpers/explanations.js';
import { createFakeDynamoDb } from '../../../persistence/test/helpers/fakeDynamoDb.js';
import { createTestBackend, createWorld, freeSeat, seatOf } from '../helpers/backend.js';

const TABLES = [
  ['in-memory table', () => createInMemoryTable({ maxPageItems: 9 })],
  ['DynamoDB adapter, real SDK client, fake endpoint', () => createDynamoTable(createFakeDynamoDb({ maxPageItems: 9 }))],
];

describe.each(TABLES)('a wedding, on the %s', (_label, createTable) => {
  test('is planned, seated, changed at the last minute and adjusted by hand', async () => {
    // 1. Create the event.
    const world = await createWorld({ data: null, backend: createTestBackend({ table: createTable() }) });
    const { must, refused, event, snapshot, getEvent, history } = world;
    expect((await must(200, 'GET', '/events')).events.map((e) => e.id)).toEqual([world.eventId]);

    // 2. Add families and guests.
    const create = async (collection, body) => Object.values(await must(201, 'POST', `${event}/${collection}`, body))[0];
    const rao = await create('families', { name: 'Rao', side: 'BRIDE' });
    const sen = await create('families', { name: 'Sen', side: 'GROOM' });
    const guest = (firstName, fields = {}) => create('guests', { firstName, rsvpStatus: 'CONFIRMED', ...fields });
    const grandmother = await guest('Amala', { familyId: rao.id, requiresWheelchair: true, requiresWarmSeating: true, dietaryNotes: 'No salt' });
    const raos = [grandmother, ...(await Promise.all(['Bina', 'Charu', 'Dev'].map((name) => guest(name, { familyId: rao.id }))))];
    const sens = await Promise.all(['Esha', 'Firoz', 'Gauri'].map((name) => guest(name, { familyId: sen.id })));
    const late = await Promise.all(['Hema', 'Ishan'].map((name) => guest(name, { familyId: sen.id, rsvpStatus: 'PENDING' })));
    const [jay, kavi, lata] = [await guest('Jay'), await guest('Kavi', { preferredZone: 'NEUTRAL' }), await guest('Lata')];

    // 3. Configure the tables.
    const warm = await create('tables', { label: 'Fireplace', capacity: 5, zone: 'WARM', wheelchairSlots: 1, shape: 'ROUND' });
    const middle = await create('tables', { label: 'Middle', capacity: 5 });
    const door = await create('tables', { label: 'Door', capacity: 4, zone: 'DRAFT_PRONE', shape: 'RECTANGLE' });

    // 4. Add relationships.
    await create('relationships', { guestIdA: raos[1].id, guestIdB: sens[0].id, type: 'CONFLICT' });
    await create('relationships', { guestIdA: kavi.id, guestIdB: jay.id, type: 'FRIEND', priority: 3 });
    expect((await getEvent()).dataVersion).toBe(1 + 2 + 12 + 3 + 2);
    expect((await must(200, 'GET', `${event}/summary`)).summary).toMatchObject({ guests: { totalGuests: 12, confirmedCount: 10, pendingCount: 2 }, activePlan: null });

    // 5. Check the feasibility.
    expect((await must(200, 'POST', `${event}/feasibility`)).report).toMatchObject({ outcome: 'FEASIBLE', blockers: [] });

    // 6. to 8. Run a job. It generates the plan and stores it with its explanations.
    const job = await world.runJob('optimize');
    expect(job).toMatchObject({ status: 'SUCCEEDED', mode: 'FULL' });

    // 9. Retrieve the plan.
    const draft = await world.getPlan(job.resultPlanId);
    expect(draft.plan).toMatchObject({ status: 'DRAFT', planNumber: 1, isStale: false, expectedAssignmentCount: 10 });
    expectExplained({ snapshot: await snapshot(), assignments: draft.assignments });
    expect(seatOf(draft.assignments, grandmother.id)).toMatchObject({ tableId: warm.id, seatNumber: 1, slotType: 'WHEELCHAIR' });

    // 10. Activate it.
    await must(200, 'POST', `${event}/plans/${draft.plan.id}/activate`, { planVersion: draft.plan.version });
    const first = await must(200, 'GET', `${event}/plans/active`);
    expect(first.assignments).toEqual(draft.assignments);

    // 11. A last-minute RSVP batch: two late guests come, two others do not.
    const rsvp = (changes) => ({ updates: changes.map(([{ id, version }, rsvpStatus]) => ({ guestId: id, rsvpStatus, version })) });
    const changes = [[late[0], 'CONFIRMED'], [late[1], 'CONFIRMED'], [lata, 'DECLINED'], [raos[3], 'DECLINED']];
    const { impact } = await must(200, 'POST', `${event}/guests/rsvp`, rsvp(changes));
    expect(impact.needsReoptimization).toBe(true);
    expect(impact.guestsToSeat.sort()).toEqual(late.map((g) => g.id).sort());
    expect(impact.seatsToRelease.map((s) => s.guestId).sort()).toEqual([lata.id, raos[3].id].sort());

    // What does not work leaves the active plan alone: an outdated batch, and a plan that no longer fits.
    await refused(409, 'VERSION_CONFLICT', 'POST', `${event}/guests/rsvp`, rsvp([[late[0], 'DECLINED'], [jay, 'DECLINED']]));
    await refused(422, 'HARD_CONSTRAINT_VIOLATION', 'POST', `${event}/plans/${first.plan.id}/adjustments`, { type: 'MOVE', guestId: jay.id, toTableId: door.id, toSeatNumber: 4, planVersion: first.plan.version });
    const review = await must(200, 'POST', `${event}/plans/${first.plan.id}/validate`);
    expect(review).toMatchObject({ isValid: false, isStale: true, violationCounts: { 'HC-05': 2, 'HC-06': 2 } });
    expect(await must(200, 'GET', `${event}/plans/active`)).toEqual({ plan: { ...first.plan, isStale: true }, assignments: first.assignments });

    // 12. Re-optimize incrementally.
    const second = await world.activatePlan('reoptimize');
    expect(second.plan).toMatchObject({ sourceMode: 'INCREMENTAL', parentPlanId: first.plan.id, planNumber: 2, isStale: false });

    // 13. Inspect the difference.
    const { summary, details } = await must(200, 'GET', `${event}/plans/${second.plan.id}/diff`);
    expect(summary).toMatchObject({ added: 2, removed: 2 });
    expect(summary.moved + summary.reseated + summary.unchanged).toBe(8);
    for (const { id } of [...late, lata, raos[3]]) expect(JSON.stringify(details)).toContain(id);

    // 14. Adjust it by hand: Jay has no family, no needs and no conflict, so any free seat is allowed.
    const target = freeSeat(second.assignments, [door.id, middle.id, warm.id], [4, 3, 2, 1]);
    const moved = await must(200, 'POST', `${event}/plans/${second.plan.id}/adjustments`, { type: 'MOVE', guestId: jay.id, ...target, planVersion: second.plan.version });
    expect(moved.planVersion).toBe(second.plan.version + 1);

    // 15. All hard constraints still hold, and every explanation is true.
    const final = await must(200, 'GET', `${event}/plans/active`);
    expect(seatOf(final.assignments, jay.id)).toMatchObject({ tableId: target.toTableId, seatNumber: target.toSeatNumber });
    const data = await snapshot();
    expect(validatePlan({ snapshot: data, assignments: final.assignments, mode: 'INCREMENTAL' }).violations).toEqual([]);
    expectExplained({ snapshot: data, assignments: final.assignments, baselineAssignments: first.assignments });
    expect((await history()).map((entry) => entry.action)).toEqual(['MANUAL_MOVE', 'PLAN_ACTIVATED', 'PLAN_REOPTIMIZED', 'RSVP_UPDATED', 'PLAN_ACTIVATED', 'PLAN_GENERATED']);

    // And nothing is left when the event is deleted.
    await must(202, 'DELETE', event);
    await world.backend.idle();
    await refused(404, 'NOT_FOUND', 'GET', event);
    expect((await must(200, 'GET', '/events')).events).toEqual([]);
    const { items } = await world.backend.table.query({ pk: `EVENT#${world.eventId}` });
    expect(items).toEqual([]);
  });
});
