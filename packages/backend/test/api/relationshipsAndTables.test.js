import { beforeEach, describe, expect, test } from 'vitest';
import { createWorld } from '../helpers/backend.js';

let world;
beforeEach(async () => {
  world = await createWorld();
});

const dataVersion = async () => (await world.getEvent()).dataVersion;

describe('relationships', () => {
  let url;
  beforeEach(() => {
    url = `${world.event}/relationships`;
  });
  const pair = (a, b, rest = {}) => ({ guestIdA: world.id.guest(a), guestIdB: world.id.guest(b), ...rest });

  test('have one canonical ID for a pair, whatever the order of the guests', async () => {
    const { must, refused, id } = world;
    const before = await dataVersion();
    const [low, high] = [id.guest('g3'), id.guest('g7')].sort();
    const { relationship } = await must(201, 'POST', url, { guestIdA: high, guestIdB: low, type: 'CONFLICT', notes: 'Business dispute' });
    expect(relationship).toMatchObject({ id: `rel_${low}__${high}`, guestIdA: low, guestIdB: high, type: 'CONFLICT', priority: null, notes: 'Business dispute', version: 1 });
    expect((await must(200, 'GET', `${url}/${relationship.id}`)).relationship).toEqual(relationship);
    expect(await dataVersion()).toBe(before + 1);
    await refused(409, 'DUPLICATE', 'POST', url, { guestIdA: low, guestIdB: high, type: 'FRIEND' });
    await refused(409, 'DUPLICATE', 'POST', url, pair('g5', 'g2', { type: 'CONFLICT' }));
  });

  test('a friendship has a priority, and it follows the type', async () => {
    const { must, id } = world;
    const { relationship } = await must(201, 'POST', url, pair('g6', 'g10', { type: 'FRIEND' }));
    expect(relationship.priority).toBe(1);
    const item = `${url}/${id.relationship('g8', 'g9')}`;
    expect((await must(200, 'PATCH', item, { version: 1, priority: 3 })).relationship).toMatchObject({ type: 'FRIEND', priority: 3, version: 2 });
    expect((await must(200, 'PATCH', item, { version: 2, type: 'CONFLICT' })).relationship).toMatchObject({ type: 'CONFLICT', priority: null, version: 3 });
    expect((await must(200, 'PATCH', item, { version: 3, type: 'FRIEND' })).relationship).toMatchObject({ type: 'FRIEND', priority: 1, version: 4 });
  });

  test('can be filtered by type and guest, and deleted', async () => {
    const { must, refused, id } = world;
    const ids = async (query) => (await must(200, 'GET', `${url}${query}`)).relationships.map((r) => r.id);
    expect(await ids('')).toHaveLength(2);
    expect(await ids('?type=FRIEND')).toEqual([id.relationship('g8', 'g9')]);
    expect(await ids(`?guestId=${id.guest('g5')}`)).toEqual([id.relationship('g2', 'g5')]);
    expect(await ids(`?guestId=${id.guest('g5')}&type=FRIEND`)).toEqual([]);
    await must(204, 'DELETE', `${url}/${id.relationship('g2', 'g5')}`);
    await refused(404, 'NOT_FOUND', 'DELETE', `${url}/${id.relationship('g2', 'g5')}`);
    expect(await ids('')).toEqual([id.relationship('g8', 'g9')]);
  });

  test('wrong input is refused', async () => {
    const { refused, must, id } = world;
    const codes = async (method, target, body) => (await refused(422, 'INPUT_INVALID', method, target, body)).details.map((d) => d.code);
    await codes('POST', url, pair('g1', 'g1', { type: 'FRIEND' }));
    await codes('POST', url, pair('g1', 'g10'));
    await codes('POST', url, pair('g1', 'g10', { type: 'ENEMY' }));
    await codes('POST', url, pair('g1', 'g10', { type: 'CONFLICT', priority: 2 }));
    await codes('POST', url, pair('g1', 'g10', { type: 'FRIEND', priority: 4 }));
    await codes('POST', url, { guestIdA: 'g1', guestIdB: id.guest('g2'), type: 'FRIEND' });
    expect(await codes('POST', url, pair('g1', 'nobody', { type: 'FRIEND' }))).toEqual(['UNKNOWN_GUEST_REFERENCE']);
    const item = `${url}/${id.relationship('g8', 'g9')}`;
    expect(await codes('PATCH', item, { version: 1, guestIdA: id.guest('g1') })).toEqual(['UNKNOWN_FIELD']);
    await codes('PATCH', item, { version: 1, priority: null });
    await must(200, 'PATCH', item, { version: 1, notes: 'From school' });
    await refused(409, 'VERSION_CONFLICT', 'PATCH', item, { version: 1, notes: 'Old' });
    await refused(404, 'NOT_FOUND', 'GET', `${url}/${id.relationship('g1', 'g2')}`);
    await refused(404, 'NOT_FOUND', 'GET', `${url}/rel_nonsense`);
  });
});

describe('tables', () => {
  let url;
  beforeEach(() => {
    url = `${world.event}/tables`;
  });

  test('are created with the default capacity of the event, listed by zone and changed', async () => {
    const { must } = world;
    const before = await dataVersion();
    const { table } = await must(201, 'POST', url, { label: 'Table 4', zone: 'WARM', wheelchairSlots: 2, positionX: 3.5, positionY: -1 });
    expect(table).toMatchObject({ id: expect.stringMatching(/^tbl_/), label: 'Table 4', capacity: 10, wheelchairSlots: 2, zone: 'WARM', shape: 'ROUND', positionX: 3.5, positionY: -1, version: 1 });
    expect((await must(200, 'GET', `${url}?zone=WARM`)).tables.map((t) => t.label).sort()).toEqual(['Table 1', 'Table 4']);
    expect((await must(200, 'GET', url)).tables).toHaveLength(4);
    const { table: changed } = await must(200, 'PATCH', `${url}/${table.id}`, { version: 1, capacity: 8, zone: 'NEUTRAL' });
    expect(changed).toEqual({ ...table, capacity: 8, zone: 'NEUTRAL', version: 2, updatedAt: expect.any(String) });
    expect((await must(200, 'GET', `${url}/${table.id}`)).table).toEqual(changed);
    expect(await dataVersion()).toBe(before + 2);
  });

  test('impossible configurations are refused, also when a change leads to one', async () => {
    const { refused, must, id } = world;
    const fields = async (method, target, body) => (await refused(422, 'INPUT_INVALID', method, target, body)).details.map((d) => d.field ?? d.code);
    await fields('POST', url, {});
    await fields('POST', url, { label: 'T', capacity: 0 });
    await fields('POST', url, { label: 'T', capacity: 31 });
    await fields('POST', url, { label: 'T', capacity: '8' });
    await fields('POST', url, { label: 'T', capacity: 4, wheelchairSlots: 5 });
    await fields('POST', url, { label: 'T', zone: 'OUTSIDE' });
    await fields('POST', url, { label: 'T', shape: 'OVAL' });
    expect(await fields('POST', url, { label: 'T', seats: 4 })).toEqual(['seats']);
    // Table 1 has 2 wheelchair seats.
    const item = `${url}/${id.table('t1')}`;
    await fields('PATCH', item, { version: 1, capacity: 1 });
    await fields('PATCH', item, { version: 1, wheelchairSlots: 7 });
    await must(200, 'PATCH', item, { version: 1, capacity: 1, wheelchairSlots: 1 });
    await refused(409, 'VERSION_CONFLICT', 'PATCH', item, { version: 1, label: 'Old' });
    await refused(404, 'NOT_FOUND', 'PATCH', `${url}/${id.table('nobody')}`, { version: 1, label: 'X' });
  });

  describe('that the active plan uses', () => {
    let active;
    let usedTable;
    beforeEach(async () => {
      active = await world.activatePlan();
      usedTable = active.assignments[0].tableId;
    });
    const planNow = () => world.must(200, 'GET', `${world.event}/plans/active`);

    test('are deleted only with force, and the plan stays active but does not validate any more', async () => {
      const { must, refused, event } = world;
      const seatedGuests = active.assignments.filter((a) => a.tableId === usedTable).length;
      const error = await refused(409, 'TABLE_IN_ACTIVE_PLAN', 'DELETE', `${url}/${usedTable}`);
      expect(error.details).toEqual([{ entityType: 'TABLE', entityId: usedTable, activePlanId: active.plan.id, seatedGuests }]);
      await refused(409, 'TABLE_IN_ACTIVE_PLAN', 'DELETE', `${url}/${usedTable}?force=false`);
      expect(await planNow()).toEqual(active);

      await must(204, 'DELETE', `${url}/${usedTable}?force=true`);
      expect(await planNow()).toEqual({ plan: { ...active.plan, isStale: true }, assignments: active.assignments });
      expect(await must(200, 'POST', `${event}/plans/${active.plan.id}/validate`)).toMatchObject({ isValid: false, isStale: true });
    });

    test('a table without guests needs no force', async () => {
      const { table } = await world.must(201, 'POST', url, { label: 'Spare' });
      await world.must(204, 'DELETE', `${url}/${table.id}`);
      expect((await world.must(200, 'GET', url)).tables).toHaveLength(3);
    });

    test('a guest who is moved to the table while it is being deleted keeps the seat', async () => {
      const { backend, call, must, id, event } = world;
      const { table } = await must(201, 'POST', url, { label: 'Spare', capacity: 4 });
      const fresh = await world.activatePlan('reoptimize');
      const used = new Set(fresh.assignments.map((a) => a.tableId));
      expect(used.has(table.id)).toBe(false);
      backend.faults.transact = async (transact, actions) => {
        delete backend.faults.transact;
        await must(200, 'POST', `${event}/plans/${fresh.plan.id}/adjustments`, { type: 'MOVE', guestId: id.guest('g10'), toTableId: table.id, toSeatNumber: 1, planVersion: fresh.plan.version });
        return transact(actions);
      };
      const { status, body } = await call('DELETE', `${url}/${table.id}`);
      expect([status, body.error.code]).toEqual([409, 'VERSION_CONFLICT']);
      expect((await must(200, 'GET', `${url}/${table.id}`)).table).toEqual(table);
      await world.refused(409, 'TABLE_IN_ACTIVE_PLAN', 'DELETE', `${url}/${table.id}`);
    });

    test('can be made smaller than the number of guests there; the validation then shows the problem', async () => {
      const { must, event } = world;
      const { table } = await must(200, 'GET', `${url}/${usedTable}`);
      await must(200, 'PATCH', `${url}/${usedTable}`, { version: table.version, capacity: 1, wheelchairSlots: 0 });
      const review = await must(200, 'POST', `${event}/plans/${active.plan.id}/validate`);
      expect(review).toMatchObject({ isValid: false, isStale: true });
      expect(review.violations.length).toBeGreaterThan(0);
    });
  });
});
