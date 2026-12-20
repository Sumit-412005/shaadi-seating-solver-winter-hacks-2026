import { beforeEach, describe, expect, test } from 'vitest';
import { createWorld } from '../helpers/backend.js';

let world;
let families;
beforeEach(async () => {
  world = await createWorld();
  families = `${world.event}/families`;
});

const dataVersion = async () => (await world.getEvent()).dataVersion;
const membersOf = async (externalId) => (await world.must(200, 'GET', `${families}/${world.id.family(externalId)}`)).members.map((g) => g.externalId).sort();

describe('families', () => {
  test('are created, listed, changed and read together with their members', async () => {
    const { must, id } = world;
    const before = await dataVersion();
    const { family } = await must(201, 'POST', families, { name: 'Verma', side: 'GROOM' });
    expect(family).toMatchObject({ id: expect.stringMatching(/^fam_/), name: 'Verma', side: 'GROOM', version: 1 });
    expect(await must(200, 'GET', `${families}/${family.id}`)).toEqual({ family, members: [] });

    const names = async (query) => (await must(200, 'GET', `${families}${query}`)).families.map((f) => f.name).sort();
    expect(await names('')).toEqual(['Patel', 'Sharma', 'Verma']);
    expect(await names('?side=GROOM')).toEqual(['Patel', 'Verma']);
    expect(await names('?side=GROOM&search=ver')).toEqual(['Verma']);

    const { family: changed } = await must(200, 'PATCH', `${families}/${family.id}`, { version: 1, name: 'Verma-Rao' });
    expect(changed).toEqual({ ...family, name: 'Verma-Rao', version: 2, updatedAt: expect.any(String) });
    expect(await dataVersion()).toBe(before + 2);
    expect(await membersOf('sharma')).toEqual(['g1', 'g2', 'g3', 'g4']);
    expect((await must(200, 'GET', `${families}/${id.family('sharma')}`)).family.name).toBe('Sharma');
  });

  test('wrong input, outdated versions and unknown families are refused', async () => {
    const { refused, must, id } = world;
    const url = `${families}/${id.family('sharma')}`;
    await refused(422, 'INPUT_INVALID', 'POST', families, {});
    await refused(422, 'INPUT_INVALID', 'POST', families, { name: 'A', side: 'BOTH' });
    await refused(422, 'INPUT_INVALID', 'POST', families, { name: 'A', members: [] });
    await refused(409, 'DUPLICATE', 'POST', families, { name: 'Sharma', externalId: 'sharma' });
    await must(200, 'PATCH', url, { version: 1, name: 'Rao' });
    await refused(409, 'VERSION_CONFLICT', 'PATCH', url, { version: 1, name: 'Old' });
    for (const method of ['GET', 'PATCH', 'DELETE']) await refused(404, 'NOT_FOUND', method, `${families}/${id.family('nobody')}`, { version: 1, name: 'X' });
  });

  test('deleting a family keeps its guests, without a family', async () => {
    const { must, refused, getGuest, id } = world;
    const before = await dataVersion();
    await must(204, 'DELETE', `${families}/${id.family('patel')}`);
    await refused(404, 'NOT_FOUND', 'GET', `${families}/${id.family('patel')}`);
    for (const g of ['g5', 'g6', 'g7', 'g11']) expect(await getGuest(g)).toMatchObject({ familyId: null, version: 2 });
    expect(await dataVersion()).toBe(before + 1);
  });
});

describe('members of a family', () => {
  const member = (externalId, version = 1) => ({ guestId: world.id.guest(externalId), version });
  const change = (externalId) => `${families}/${world.id.family(externalId)}/members`;

  test('join and leave in one step, also from another family', async () => {
    const { must, getGuest } = world;
    const before = await dataVersion();
    const { family, guests } = await must(200, 'POST', change('sharma'), { add: [member('g10'), member('g7'), member('g2')], remove: [member('g4')] });
    expect(family.name).toBe('Sharma');
    expect(guests.map((g) => [g.externalId, g.familyId, g.version])).toEqual([
      ['g10', family.id, 2],
      ['g7', family.id, 2],
      ['g2', family.id, 1], // Was a member already.
      ['g4', null, 2],
    ]);
    for (const guest of guests) expect(await getGuest(guest.externalId)).toEqual(guest);
    expect(await membersOf('sharma')).toEqual(['g1', 'g10', 'g2', 'g3', 'g7']);
    expect(await membersOf('patel')).toEqual(['g11', 'g5', 'g6']);
    expect(await dataVersion()).toBe(before + 1);
  });

  test('a change that is already true writes nothing', async () => {
    const writes = world.backend.writes();
    await world.must(200, 'POST', change('sharma'), { add: [member('g1')] });
    expect(world.backend.writes()).toBe(writes);
  });

  test('wrong changes are refused as a whole', async () => {
    const { refused, must, id } = world;
    const codes = async (status, code, body) => (await refused(status, code, 'POST', change('sharma'), body)).details.map((d) => d.code ?? d.currentVersion);
    expect(await codes(422, 'INPUT_INVALID', {})).toEqual(['EMPTY_CHANGE']);
    expect(await codes(422, 'INPUT_INVALID', { add: 'g10' })).toContain('INVALID_LIST');
    expect(await codes(422, 'INPUT_INVALID', { add: [member('g10')], remove: [member('g10')] })).toEqual(['DUPLICATE_GUEST_ID']);
    expect(await codes(422, 'INPUT_INVALID', { add: [{ guestId: 'g10', version: 1 }] })).toEqual(['INVALID_ID']);
    expect(await codes(422, 'INPUT_INVALID', { add: [{ guestId: id.guest('g10') }] })).toEqual(['INVALID_VERSION']);
    expect(await codes(422, 'INPUT_INVALID', { add: [member('nobody')] })).toEqual(['UNKNOWN_GUEST_REFERENCE']);
    expect(await codes(422, 'INPUT_INVALID', { add: [member('g10')], remove: [member('g5')] })).toEqual(['NOT_A_FAMILY_MEMBER']);
    expect(await codes(422, 'INPUT_INVALID', { add: Array.from({ length: 51 }, (_, i) => member(`x${i}`)) })).toEqual(['TOO_MANY_GUESTS']);
    await must(200, 'PATCH', `${world.event}/guests/${id.guest('g10')}`, { version: 1, lastName: 'Rao' });
    expect(await codes(409, 'VERSION_CONFLICT', { add: [member('g10'), member('g9')] })).toEqual([2]);
    expect(await membersOf('sharma')).toEqual(['g1', 'g2', 'g3', 'g4']);
    await refused(404, 'NOT_FOUND', 'POST', change('nobody'), { add: [member('g9')] });
  });
});
