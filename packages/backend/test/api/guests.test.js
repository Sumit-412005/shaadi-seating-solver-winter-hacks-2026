import { generateImportId } from '@shaadi/domain';
import { beforeEach, describe, expect, test } from 'vitest';
import { createWorld } from '../helpers/backend.js';

let world;
let guests;
beforeEach(async () => {
  world = await createWorld();
  guests = `${world.event}/guests`;
});

const dataVersion = async () => (await world.getEvent()).dataVersion;

describe('adding guests', () => {
  test('a guest gets defaults, an ID and a new data version of the event', async () => {
    const { must, id } = world;
    const before = await dataVersion();
    const { guest } = await must(201, 'POST', guests, { firstName: 'Nina', familyId: id.family('patel'), requiresWarmSeating: true, preferredZone: 'WARM', vipTier: 'VIP' });
    expect(guest).toMatchObject({
      id: expect.stringMatching(/^gst_/),
      firstName: 'Nina',
      lastName: '',
      familyId: id.family('patel'),
      rsvpStatus: 'CONFIRMED',
      requiresWheelchair: false,
      requiresWarmSeating: true,
      preferredZone: 'WARM',
      vipTier: 'VIP',
      externalId: null,
      version: 1,
    });
    expect((await must(200, 'GET', `${guests}/${guest.id}`)).guest).toEqual(guest);
    expect(await dataVersion()).toBe(before + 1);
  });

  test('an externalId gives the ID that an import would give, so the same guest cannot be added twice', async () => {
    const { must, refused, eventId } = world;
    const { guest } = await must(201, 'POST', guests, { firstName: 'Nina', externalId: ' row-77 ' });
    expect(guest).toMatchObject({ id: generateImportId(eventId, 'GUEST', 'row-77'), externalId: 'row-77' });
    await refused(409, 'DUPLICATE', 'POST', guests, { firstName: 'Nina again', externalId: 'row-77' });
    await refused(409, 'DUPLICATE', 'POST', guests, { firstName: 'Asha', externalId: 'g1' });
  });

  test.each([
    ['no name', {}, 'firstName'],
    ['a name that is no text', { firstName: 42 }, 'firstName'],
    ['an unknown RSVP status', { firstName: 'A', rsvpStatus: 'MAYBE' }, 'rsvpStatus'],
    ['a wheelchair flag that is no boolean', { firstName: 'A', requiresWheelchair: 'yes' }, 'requiresWheelchair'],
    ['an unknown zone', { firstName: 'A', preferredZone: 'HOT' }, 'preferredZone'],
    ['notes of 501 characters', { firstName: 'A', dietaryNotes: 'x'.repeat(501) }, 'dietaryNotes'],
    ['a misspelled field', { firstName: 'A', requiresWheelchiar: true }, 'requiresWheelchiar'],
    ['an ID of its own', { firstName: 'A', id: 'gst_1' }, 'id'],
  ])('%s is refused', async (_label, input, field) => {
    const { details } = await world.refused(422, 'INPUT_INVALID', 'POST', guests, input);
    expect(details.map((issue) => issue.field)).toContain(field);
  });

  test('a family that does not exist is refused', async () => {
    const error = await world.refused(422, 'INPUT_INVALID', 'POST', guests, { firstName: 'Nina', familyId: world.id.family('nobody') });
    expect(error.details).toMatchObject([{ code: 'UNKNOWN_FAMILY_REFERENCE' }]);
  });

  test('the number of guests of an event is limited', async () => {
    world.backend.faults.count = async (count, query) => (query.skPrefix === 'GUEST#' ? { count: 1000, lastKey: null } : count(query));
    const error = await world.refused(422, 'INPUT_INVALID', 'POST', guests, { firstName: 'One too many' });
    expect(error.details).toMatchObject([{ ruleId: 'IV-06', code: 'MAX_GUESTS_EXCEEDED' }]);
  });
});

test('guests can be filtered', async () => {
  const { must, id } = world;
  const names = async (query) => (await must(200, 'GET', `${guests}?${query}`)).guests.map((g) => g.firstName).sort();
  expect(await names('')).toHaveLength(13);
  expect(await names('rsvpStatus=PENDING')).toEqual(['Kiran', 'Lalit']);
  expect(await names(`familyId=${id.family('patel')}`)).toEqual(['Esha', 'Farhan', 'Gita', 'Kiran']);
  expect(await names('familyId=none&rsvpStatus=CONFIRMED')).toEqual(['Hari', 'Indu', 'Jaya']);
  expect(await names('requiresWheelchair=true')).toEqual(['Asha']);
  expect(await names('requiresWheelchair=false&search=sharma')).toEqual(['Bela', 'Chand', 'Devi']);
  expect(await names('requiresWarmSeating=true')).toEqual(['Asha']);
  expect(await names('search=ha')).toEqual(['Asha', 'Bela', 'Chand', 'Devi', 'Esha', 'Farhan', 'Hari']);
  expect(await names('search=')).toHaveLength(13);
});

describe('the flags for wheelchair and warmth', () => {
  const FLAGS = ['requiresWheelchair', 'requiresWarmSeating'];

  test.each(FLAGS)('%s is stored as it is given, and is false if it is missing', async (flag) => {
    const { must } = world;
    for (const [input, stored] of [[{ [flag]: true }, true], [{ [flag]: false }, false], [{}, false]]) {
      const { guest } = await must(201, 'POST', guests, { firstName: 'Nina', ...input });
      expect((await must(200, 'GET', `${guests}/${guest.id}`)).guest).toMatchObject({ requiresWheelchair: false, requiresWarmSeating: false, [flag]: stored });
    }
  });

  test.each(['false', 'true', '', 0, 1, null])('%j is refused, not converted', async (value) => {
    const { refused, id, event } = world;
    for (const flag of FLAGS) {
      const issue = { code: 'INVALID_BOOLEAN', field: flag };
      expect((await refused(422, 'INPUT_INVALID', 'POST', guests, { firstName: 'Nina', [flag]: value })).details).toMatchObject([issue]);
      expect((await refused(422, 'INPUT_INVALID', 'PATCH', `${guests}/${id.guest('g1')}`, { version: 1, [flag]: value })).details).toMatchObject([issue]);
      await refused(422, 'INPUT_INVALID', 'POST', `${event}/import`, { guests: [{ externalId: 'n1', firstName: 'Nina', rsvpStatus: 'CONFIRMED', [flag]: value }] });
    }
  });
});

describe('changing a guest', () => {
  test('changes the given fields, counts the versions, and leaves the other guests alone', async () => {
    const { must, getGuest, id } = world;
    const [before, version] = [await getGuest('g2'), await dataVersion()];
    const { guest } = await must(200, 'PATCH', `${guests}/${before.id}`, { version: 1, requiresWarmSeating: true, familyId: null });
    expect(guest).toEqual({ ...before, requiresWarmSeating: true, familyId: null, version: 2, updatedAt: expect.any(String) });
    expect(await getGuest('g2')).toEqual(guest);
    expect(await dataVersion()).toBe(version + 1);
    expect((await must(200, 'GET', `${world.event}/families/${id.family('sharma')}`)).members.map((g) => g.externalId).sort()).toEqual(['g1', 'g3', 'g4']);
  });

  test('a change of the RSVP status is noted in the history, other changes are not', async () => {
    const { must, history, id } = world;
    const before = await history();
    await must(200, 'PATCH', `${guests}/${id.guest('g12')}`, { version: 1, lastName: 'Verma' });
    expect(await history()).toEqual(before);
    await must(200, 'PATCH', `${guests}/${id.guest('g12')}`, { version: 2, rsvpStatus: 'CONFIRMED' });
    const [entry, ...rest] = await history();
    expect(rest).toEqual(before);
    expect(entry).toMatchObject({
      action: 'RSVP_UPDATED',
      actorId: 'planner',
      summary: 'RSVP changed for 1 guest: 1 confirmed.',
      details: { changes: [{ guestId: id.guest('g12'), from: 'PENDING', to: 'CONFIRMED' }] },
    });
  });

  test('a request without an effect writes nothing', async () => {
    const { must, getGuest, backend } = world;
    const before = await getGuest('g2');
    const writes = backend.writes();
    expect((await must(200, 'PATCH', `${guests}/${before.id}`, { version: 1, firstName: 'Bela', rsvpStatus: 'CONFIRMED' })).guest).toEqual(before);
    expect(backend.writes()).toBe(writes);
  });

  test('outdated versions, unknown guests and wrong values are refused', async () => {
    const { must, refused, id } = world;
    const url = `${guests}/${id.guest('g2')}`;
    await must(200, 'PATCH', url, { version: 1, lastName: 'Rao' });
    expect((await refused(409, 'VERSION_CONFLICT', 'PATCH', url, { version: 1, lastName: 'Old' })).details).toMatchObject([{ entityType: 'GUEST', entityId: id.guest('g2'), currentVersion: 2 }]);
    await refused(422, 'INPUT_INVALID', 'PATCH', url, { lastName: 'No version' });
    await refused(422, 'INPUT_INVALID', 'PATCH', url, { version: 2, firstName: '' });
    await refused(422, 'INPUT_INVALID', 'PATCH', url, { version: 2, externalId: 'other' });
    await refused(422, 'INPUT_INVALID', 'PATCH', url, { version: 2, familyId: id.family('nobody') });
    await refused(404, 'NOT_FOUND', 'PATCH', `${guests}/${id.guest('nobody')}`, { version: 1, lastName: 'Rao' });
    await refused(404, 'NOT_FOUND', 'PATCH', `${guests}/not-an-id`, { version: 1, lastName: 'Rao' });
  });
});

test('deleting a guest deletes the relationships of the guest as well', async () => {
  const { must, refused, id, event } = world;
  const before = await dataVersion();
  await must(204, 'DELETE', `${guests}/${id.guest('g5')}`);
  await refused(404, 'NOT_FOUND', 'GET', `${guests}/${id.guest('g5')}`);
  await refused(404, 'NOT_FOUND', 'DELETE', `${guests}/${id.guest('g5')}`);
  expect((await must(200, 'GET', `${event}/relationships`)).relationships.map((r) => r.id)).toEqual([id.relationship('g8', 'g9')]);
  expect(await dataVersion()).toBe(before + 1);
});

describe('the RSVP batch', () => {
  const entry = (externalId, rsvpStatus, version = 1) => ({ guestId: world.id.guest(externalId), rsvpStatus, version });

  test('changes all guests at once, with one data version and one history entry', async () => {
    const { must, getGuest, history, id } = world;
    const before = await dataVersion();
    const { guests: updated, impact } = await must(200, 'POST', `${guests}/rsvp`, { updates: [entry('g11', 'CONFIRMED'), entry('g5', 'DECLINED'), entry('g8', 'CONFIRMED')] });
    expect(updated.map((g) => [g.externalId, g.rsvpStatus])).toEqual([['g11', 'CONFIRMED'], ['g5', 'DECLINED'], ['g8', 'CONFIRMED']]);
    for (const guest of updated) expect(await getGuest(guest.externalId)).toEqual(guest);
    expect(await dataVersion()).toBe(before + 1);
    expect(impact).toEqual({ activePlanId: null, seatsToRelease: [], guestsToSeat: [], needsReoptimization: false });
    const [{ summary, details }] = await history();
    expect(summary).toBe('RSVP changed for 2 guests: 1 confirmed, 1 declined.');
    expect(details.changes.map((c) => c.guestId)).toEqual([id.guest('g11'), id.guest('g5')]);
  });

  test('says what the change means for the active plan', async () => {
    const { must, activatePlan, id } = world;
    const { plan, assignments } = await activatePlan();
    const seat = assignments.find((a) => a.guestId === id.guest('g5'));
    const { impact } = await must(200, 'POST', `${guests}/rsvp`, { updates: [entry('g11', 'CONFIRMED'), entry('g5', 'DECLINED'), entry('g12', 'DECLINED')] });
    expect(impact).toEqual({
      activePlanId: plan.id,
      seatsToRelease: [{ guestId: id.guest('g5'), tableId: seat.tableId, seatNumber: seat.seatNumber }],
      guestsToSeat: [id.guest('g11')],
      needsReoptimization: true,
    });
    const stored = await must(200, 'GET', `${world.event}/plans/active`);
    expect(stored).toEqual({ plan: { ...plan, isStale: true }, assignments });
  });

  test('AC-07: one outdated version, and no guest of the family is changed', async () => {
    const { must, refused, getGuest, id } = world;
    await must(200, 'PATCH', `${guests}/${id.guest('g6')}`, { version: 1, lastName: 'Rao' });
    const error = await refused(409, 'VERSION_CONFLICT', 'POST', `${guests}/rsvp`, { updates: ['g5', 'g6', 'g7'].map((g) => entry(g, 'DECLINED')) });
    expect(error.details).toEqual([{ entityType: 'GUEST', entityId: id.guest('g6'), currentVersion: 2 }]);
    for (const g of ['g5', 'g6', 'g7']) expect((await getGuest(g)).rsvpStatus).toBe('CONFIRMED');
  });

  test('a change that comes between reading and writing is found by the transaction', async () => {
    const { backend, refused, getGuest, id } = world;
    const { guests: repository } = backend.repositories;
    backend.faults.transact = async (transact, actions) => {
      delete backend.faults.transact;
      await repository.update(await repository.get(world.eventId, id.guest('g6')), { lastName: 'Rao' }, { now: '2026-12-18T12:00:00.000Z' });
      return transact(actions);
    };
    const before = backend.writes();
    const { status, body } = await world.call('POST', `${guests}/rsvp`, { updates: ['g5', 'g6', 'g7'].map((g) => entry(g, 'DECLINED')) });
    expect([status, body.error.code]).toEqual([409, 'VERSION_CONFLICT']);
    expect(body.error.details).toMatchObject([{ entityId: id.guest('g6'), currentVersion: 2 }]);
    expect(backend.writes()).toBe(before + 1); // Only the change in between.
    for (const g of ['g5', 'g6', 'g7']) expect((await getGuest(g)).rsvpStatus).toBe('CONFIRMED');
    await refused(409, 'VERSION_CONFLICT', 'POST', `${guests}/rsvp`, { updates: [entry('g6', 'DECLINED')] });
  });

  test('a batch that changes nothing writes nothing', async () => {
    const { must, backend } = world;
    const writes = backend.writes();
    const result = await must(200, 'POST', `${guests}/rsvp`, { updates: [entry('g5', 'CONFIRMED')] });
    expect(result.guests).toEqual([await world.getGuest('g5')]);
    expect(backend.writes()).toBe(writes);
  });

  test('wrong batches are refused as a whole', async () => {
    const { refused, id } = world;
    const send = (body) => refused(422, 'INPUT_INVALID', 'POST', `${guests}/rsvp`, body);
    const codes = async (body) => (await send(body)).details.map((d) => d.code);
    expect(await codes({})).toEqual(['EMPTY_BATCH_RSVP']);
    expect(await codes({ updates: [] })).toEqual(['EMPTY_BATCH_RSVP']);
    expect(await codes({ updates: [entry('g5', 'DECLINED'), entry('g5', 'CONFIRMED')] })).toHaveLength(1);
    expect(await codes({ updates: Array.from({ length: 51 }, (_, i) => entry(`x${i}`, 'DECLINED')) })).toContain('BATCH_RSVP_LIMIT_EXCEEDED');
    expect((await send({ updates: [entry('g5', 'DECLINED'), entry('nobody', 'DECLINED')] })).details).toMatchObject([{ code: 'UNKNOWN_GUEST_REFERENCE', entityId: id.guest('nobody') }]);
    expect((await send({ updates: [{ ...entry('g5', 'DECLINED'), note: 'x' }] })).details).toMatchObject([{ code: 'UNKNOWN_FIELD', field: 'updates[0].note' }]);
    expect((await send({ updates: [entry('g5', 'PERHAPS', 0)] })).details.length).toBeGreaterThanOrEqual(2);
    await send({ updates: ['g5'] });
  });
});
