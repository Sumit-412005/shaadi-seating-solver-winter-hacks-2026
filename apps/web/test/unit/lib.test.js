import { describe, expect, test, vi } from 'vitest';
import { reasonsOf } from '../../src/lib/errors.js';
import { seatPositions } from '../../src/lib/floor.js';
import { count, formatDay, formatPercentDown } from '../../src/lib/format.js';
import { readImportFile } from '../../src/lib/importFile.js';
import { isOvertaken, pollJob } from '../../src/lib/jobPolling.js';
import { seatingPlanCsv } from '../../src/lib/csv.js';
import { nextStepOf } from '../../src/lib/nextStep.js';
import { buildSeatingView, changesByTable, familiesWithMembers, filterGuests, initialsOf, seatsByGuest, seatsOfTable, suggestTableLabel, withNames } from '../../src/lib/seating.js';

const guest = (id, firstName, rest = {}) => ({ id, firstName, lastName: '', familyId: null, rsvpStatus: 'CONFIRMED', requiresWheelchair: false, requiresWarmSeating: false, preferredZone: null, dietaryNotes: '', ...rest });
const seat = (guestId, tableId, seatNumber, rest = {}) => ({ guestId, tableId, seatNumber, slotType: 'STANDARD', isLocked: false, ...rest });
const data = {
  families: [{ id: 'f1', name: 'Rao' }, { id: 'f2', name: 'Bose' }],
  tables: [{ id: 't10', label: 'Table 10', capacity: 2, wheelchairSlots: 0, zone: 'WARM', shape: 'ROUND' }, { id: 't2', label: 'Table 2', capacity: 3, wheelchairSlots: 1, zone: 'NEUTRAL', shape: 'ROUND' }],
  guests: [
    guest('a', 'Asha', { familyId: 'f1', lastName: 'Rao', requiresWheelchair: true }),
    guest('b', 'Bela', { familyId: 'f1', lastName: 'Rao', rsvpStatus: 'DECLINED' }),
    guest('c', 'Chand', { familyId: 'f2', rsvpStatus: 'PENDING' }),
    guest('d', 'Devi'),
  ],
  relationships: [{ id: 'r', guestIdA: 'a', guestIdB: 'd', type: 'CONFLICT', priority: 1 }],
  assignments: [seat('a', 't2', 1, { slotType: 'WHEELCHAIR' }), seat('b', 't10', 2)],
};
const view = buildSeatingView(data);
const names = (guests) => guests.map(({ firstName }) => firstName);

describe('the seating view', () => {
  test('knows who waits for a seat, which seats are held for nobody, and what is free', () => {
    expect([names(view.seatedGuests), names(view.unseatedGuests)]).toEqual([['Asha'], ['Devi']]);
    expect(view.seatsToRelease.map(({ guestId }) => guestId)).toEqual(['b']);
    expect([view.capacity, view.assigned, view.available]).toEqual([5, 2, 3]);
    expect(view.sortedTables.map(({ label }) => label)).toEqual(['Table 2', 'Table 10']);
  });

  test('a table has all its seats, with the wheelchair seats first', () => {
    expect(seatsOfTable(data.tables[1], view).map(({ seatNumber, slotType, guest: g }) => [seatNumber, slotType, g?.id ?? null])).toEqual([[1, 'WHEELCHAIR', 'a'], [2, 'STANDARD', null], [3, 'STANDARD', null]]);
  });

  test('without a plan, every confirmed guest waits', () => {
    expect(names(buildSeatingView({ ...data, assignments: null }).unseatedGuests)).toEqual(['Asha', 'Devi']);
  });

  test('seats that a deleted or smaller table has lost belong to nobody', () => {
    const [warm, neutral] = data.tables;
    const assignments = [seat('a', 't2', 1), seat('b', 't2', 3), seat('d', 't10', 1)];
    const before = buildSeatingView({ ...data, assignments });
    expect([before.assigned, before.available, names(before.unseatedGuests)]).toEqual([3, 2, []]);

    const smaller = buildSeatingView({ ...data, assignments, tables: [warm, { ...neutral, capacity: 2 }] });
    expect([smaller.capacity, smaller.assigned, smaller.available]).toEqual([4, 2, 2]);
    expect([smaller.seatOf.has('b'), smaller.seatsToRelease]).toEqual([false, []]);

    const deleted = buildSeatingView({ ...data, assignments, tables: [neutral] });
    expect([deleted.capacity, deleted.assigned, deleted.available]).toEqual([3, 2, 1]);
    expect([names(deleted.seatedGuests), names(deleted.unseatedGuests)]).toEqual([['Asha'], ['Devi']]);
    expect(names(filterGuests(data.guests, deleted, { seated: 'NO' }))).toEqual(['Chand', 'Devi']);
  });

  test('messages of the backend get names for the IDs that the page knows', () => {
    const known = buildSeatingView({
      guests: [guest('gst_01A', 'Asha', { lastName: 'Rao' }), guest('gst_x2B', '$& Co')],
      families: [{ id: 'fam_x1', name: 'Rao Family' }],
      tables: [{ ...data.tables[0], id: 'tbl_x3' }],
      relationships: [],
      assignments: null,
    });
    expect(withNames('Conflicting guests "gst_01A" and "gst_x2B" are both seated at table "tbl_x3".', known)).toBe('Conflicting guests "Asha Rao" and "$& Co" are both seated at table "Table 10".');
    expect(withNames('Confirmed guest "gst_01A" has 2 assignments (tbl_x3#1, tbl_x3#2).', known)).toBe('Confirmed guest "Asha Rao" has 2 assignments (Table 10#1, Table 10#2).');
    expect(withNames('The family fam_x1 is large.', known)).toBe('The family Rao Family is large.');
    for (const text of ['Assignment references unknown table "tbl_gone".', 'rel_gst_01A__gst_x2B', 'No IDs here.']) expect(withNames(text, known)).toBe(text);
  });

  test('a filter or an order that does not exist is ignored', () => {
    const all = names(filterGuests(data.guests, view));
    for (const value of ['SOMETHING', 'constructor', '__proto__', 'toString']) {
      expect(names(filterGuests(data.guests, view, { need: value }))).toEqual(all);
      expect(names(filterGuests(data.guests, view, { sort: value }))).toEqual(all);
    }
  });

  test('filters and sorts', () => {
    expect(names(filterGuests(data.guests, view, { search: 'rao ash' }))).toEqual(['Asha']);
    expect(names(filterGuests(data.guests, view, { need: 'CONFLICT' }))).toEqual(['Asha', 'Devi']);
    expect(names(filterGuests(data.guests, view, { seated: 'NO' }))).toEqual(['Chand', 'Devi']);
    expect(names(filterGuests(data.guests, view, { familyId: 'none' }))).toEqual(['Devi']);
    expect(names(filterGuests(data.guests, view, { sort: 'family' }))).toEqual(['Chand', 'Asha', 'Bela', 'Devi']);
    expect(names(filterGuests(data.guests, view, { sort: 'table' }))).toEqual(['Asha', 'Bela', 'Chand', 'Devi']);
  });

  test('the RSVP groups start with open answers and contain guests without a family', () => {
    expect(familiesWithMembers(view).map(({ name, members, pending }) => [name, members.length, pending])).toEqual([['Bose', 1, 1], ['Devi', 1, 0], ['Rao', 2, 0]]);
    expect(familiesWithMembers(view, { onlyPending: true }).map(({ name }) => name)).toEqual(['Bose']);
    expect(familiesWithMembers(view, { search: 'bela' }).map(({ name }) => name)).toEqual(['Rao']);
  });
});

test('a new table gets a name that no table has', () => {
  const tables = (...labels) => labels.map((label) => ({ label }));
  expect(suggestTableLabel([])).toBe('Table 01');
  expect(suggestTableLabel(tables('Table 01', 'Table 02'))).toBe('Table 03');
  expect(suggestTableLabel(tables('Table 1', 'Table 3'))).toBe('Table 04');
  expect(suggestTableLabel(tables('Table 04', 'table 5', 'Head table'))).toBe('Table 06');
  expect(suggestTableLabel(tables(...Array.from({ length: 99 }, (_, i) => `Table ${i + 1}`)))).toBe('Table 100');
});

test('changes by table name everybody once at each table', () => {
  const details = { added: ['n'], removed: ['x'], moved: [{ guestId: 'm', fromTableId: 't1', toTableId: 't2' }], reseated: [{ guestId: 's', tableId: 't2' }], unchanged: ['u'] };
  expect(changesByTable(details, { after: seatsByGuest([seat('n', 't1', 1)]), before: seatsByGuest([seat('x', 't3', 1)]) })).toEqual([
    { tableId: 't1', arriving: ['n'], leaving: ['m'], reseated: [] },
    { tableId: 't3', arriving: [], leaving: ['x'], reseated: [] },
    { tableId: 't2', arriving: ['m'], leaving: [], reseated: ['s'] },
  ]);
});

describe('the next step', () => {
  const summary = (guests, tables) => ({ guests: { totalGuests: guests, confirmedCount: guests }, tables: { totalTables: tables } });
  test.each([
    ['ADD_GUESTS', summary(0, 0), null],
    ['ADD_TABLES', summary(3, 0), null],
    ['OPTIMIZE', summary(3, 1), null],
    ['NONE', summary(3, 1), { isStale: false }],
    ['REOPTIMIZE', summary(3, 1), { isStale: true }],
  ])('%s', (kind, numbers, plan) => {
    const step = nextStepOf({ summary: numbers, plan, view });
    expect(step.kind).toBe(kind);
    if (plan?.isStale) expect(`${step.title} ${step.text}`).not.toMatch(/\bvalid\b/i);
  });
});

test('the CSV has one line per seated guest and no formulas', () => {
  const guests = [{ ...data.guests[0], firstName: '=HYPERLINK("x")', dietaryNotes: 'no nuts, please' }, ...data.guests.slice(1)];
  const lines = seatingPlanCsv(buildSeatingView({ ...data, guests })).split('\r\n');
  expect(lines).toHaveLength(3);
  expect(lines[1]).toContain(`"'=HYPERLINK(""x"") Rao"`);
  expect(lines[1]).toContain('"no nuts, please"');
});

test('seats do not overlap and stay inside the drawing', () => {
  for (const shape of ['ROUND', 'RECTANGLE', 'HEAD']) {
    for (let seats = 1; seats <= 30; seats++) {
      const places = seatPositions(shape, seats);
      expect(places).toHaveLength(seats);
      expect(places.every(({ x, y }) => x > 0 && x < 100 && y > 0 && y < 100)).toBe(true);
      expect(new Set(places.map(({ x, y }) => `${x.toFixed(2)} ${y.toFixed(2)}`)).size).toBe(seats);
    }
  }
});

test('an import file gets the same ID every time', () => {
  const text = '{"guests":[]}';
  expect(readImportFile(text, 'evt_1')).toEqual(readImportFile(text, 'evt_1'));
  expect(readImportFile(text, 'evt_1').importId).not.toBe(readImportFile(text, 'evt_2').importId);
  expect(readImportFile('{"importId":"mine","guests":[]}', 'evt_1').importId).toBe('mine');
  expect(() => readImportFile('{"people":[]}', 'evt_1')).toThrow(/at least one of these lists/);
});

test('a run without a plan is overtaken by the next change of the event', () => {
  for (const status of ['INVALID_INPUT', 'INFEASIBLE', 'NO_SOLUTION_FOUND']) {
    expect(isOvertaken({ status, inputDataVersion: 4 }, { dataVersion: 4 })).toBe(false);
    expect(isOvertaken({ status, inputDataVersion: 4 }, { dataVersion: 5 })).toBe(true);
    // Stored before jobs knew their data version.
    expect(isOvertaken({ status }, { dataVersion: 1 })).toBe(true);
    expect(isOvertaken({ status, inputDataVersion: null }, { dataVersion: 1 })).toBe(true);
  }
  // These say something about the run, or about a plan that has its own data version.
  for (const status of ['SUCCEEDED', 'FAILED', 'RUNNING']) expect(isOvertaken({ status, inputDataVersion: 4 }, { dataVersion: 5 })).toBe(false);
});

describe('following a job', () => {
  const follow = (...answers) => {
    const getJob = vi.fn(async () => {
      const next = answers.shift();
      if (next.status === undefined || typeof next.status === 'number') throw next;
      return next;
    });
    const onUpdate = vi.fn();
    const controller = new AbortController();
    return { getJob, onUpdate, controller, result: pollJob({ getJob, onUpdate, signal: controller.signal, pollMs: 1 }) };
  };

  test.each(['SUCCEEDED', 'INVALID_INPUT', 'INFEASIBLE', 'NO_SOLUTION_FOUND', 'FAILED'])('ends with %s', async (status) => {
    const { result, getJob, onUpdate } = follow({ status: 'QUEUED' }, { status: 'RUNNING' }, { status });
    expect(await result).toEqual({ status });
    expect(getJob).toHaveBeenCalledTimes(3);
    expect(onUpdate.mock.calls.map(([job]) => job.status)).toEqual(['QUEUED', 'RUNNING', status]);
  });

  test('survives lost answers, but not a refusal', async () => {
    expect(await follow({ status: 0 }, { status: 503 }, { status: 'SUCCEEDED' }).result).toEqual({ status: 'SUCCEEDED' });
    await expect(follow({ status: 404 }).result).rejects.toEqual({ status: 404 });
    await expect(follow(...Array.from({ length: 5 }, () => ({ status: 0 }))).result).rejects.toEqual({ status: 0 });
  });

  test('stops when the screen is closed', async () => {
    const { controller, result, getJob } = follow({ status: 'RUNNING' });
    controller.abort();
    await expect(result).rejects.toHaveProperty('name', 'AbortError');
    expect(getJob).not.toHaveBeenCalled();
  });
});

test('texts', () => {
  expect([count(1, 'guest'), count(1200, 'guest'), count(2, 'family', 'families')]).toEqual(['1 guest', '1,200 guests', '2 families']);
  expect(formatDay('2026-12-20')).toBe('20 December 2026');
  // Never "100%" when somebody has moved.
  expect(formatPercentDown(399.9 / 400)).toBe('99.9%');
  expect(formatPercentDown(1)).toBe('100%');
  expect(initialsOf(guest('x', 'Élodie'))).toBe('É');
  expect(reasonsOf({ message: 'a', details: [{ message: 'b' }, { message: 'b' }, { message: 'a' }, {}] })).toEqual(['b']);
});
