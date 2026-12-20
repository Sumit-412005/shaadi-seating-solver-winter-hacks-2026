/** The 400-guest sample wedding through the API (`AC-04`, `AC-06`, `AC-11`, `AC-14`, `ARCHITECTURE.md` §12). */
import { validatePlan } from '@shaadi/validator';
import { beforeAll, describe, expect, test } from 'vitest';
import { expectExplained } from '../../../optimizer/test/helpers/explanations.js';
import { createTestBackend, createWorld, seatOf } from '../helpers/backend.js';

/** The default budget of the optimizer instead of the small one of the other tests. */
const DEFAULT_BUDGET = { optimizerDefaults: undefined };

let world;
let first;
let second;
let locked;
let declined;
let confirmed;
/** Size of every task input and output in bytes. */
const payloads = [];

/**
 * One story for all tests of this file: import the sample, seat it, lock every 60th seat, change nine RSVPs
 * and re-optimize.
 */
beforeAll(async () => {
  const backend = createTestBackend();
  for (const [name, task] of Object.entries(backend.tasks)) {
    backend.tasks[name] = async (input) => {
      const output = await task(input);
      for (const payload of [input, output]) payloads.push({ name, bytes: Buffer.byteLength(JSON.stringify(payload)) });
      return output;
    };
  }
  world = await createWorld({ backend, data: null, event: DEFAULT_BUDGET });
  const { must, event, snapshot } = world;
  expect((await must(200, 'POST', `${event}/import/sample`)).import.status).toBe('COMPLETED');
  first = await world.activatePlan();

  let planVersion = first.plan.version;
  locked = first.assignments.filter((_, i) => i % 60 === 0);
  for (const { guestId } of locked) {
    ({ planVersion } = await must(200, 'POST', `${event}/plans/${first.plan.id}/adjustments`, { type: 'TOGGLE_LOCK', guestId, planVersion }));
  }

  const { guests } = await snapshot();
  const isLocked = (guest) => locked.some((a) => a.guestId === guest.id);
  declined = guests.filter((g) => g.rsvpStatus === 'CONFIRMED' && !isLocked(g)).filter((_, i) => i % 75 === 5).slice(0, 5);
  const pending = Map.groupBy(guests.filter((g) => g.rsvpStatus === 'PENDING' && g.familyId), (g) => g.familyId);
  confirmed = [...pending.values()].find((members) => members.length === 4);
  const update = (rsvpStatus) => ({ id, version }) => ({ guestId: id, rsvpStatus, version });
  const { impact } = await must(200, 'POST', `${event}/guests/rsvp`, { updates: [...declined.map(update('DECLINED')), ...confirmed.map(update('CONFIRMED'))] });
  expect([impact.seatsToRelease.length, impact.guestsToSeat.length]).toEqual([5, 4]);
  second = await world.activatePlan('reoptimize');
});

const violationsOf = async ({ plan, assignments }) => validatePlan({ snapshot: await world.snapshot(), assignments, mode: plan.sourceMode }).violations;

test('AC-04: all 400 guests are seated without a violation', async () => {
  expect(first.plan).toMatchObject({ status: 'ACTIVE', expectedAssignmentCount: 400, validationSummary: { isValid: true, violationCount: 0, confirmedCount: 400, seatedCount: 400 } });
  expect(first.assignments).toHaveLength(400);
  expect(new Set(first.assignments.map((a) => `${a.tableId} ${a.seatNumber}`)).size).toBe(400);
});

test('AC-06: after nine RSVP changes, the unaffected guests and all locked seats stay where they were', async () => {
  const { summary } = await world.must(200, 'GET', `${world.event}/plans/${second.plan.id}/diff`);
  expect(summary).toMatchObject({ added: 4, removed: 5, unlockedDueToInvalidity: [] });
  expect(await violationsOf(second)).toEqual([]);

  const unaffected = first.assignments.filter((a) => !declined.some((g) => g.id === a.guestId));
  expect(unaffected).toHaveLength(395);
  const kept = unaffected.filter((a) => seatOf(second.assignments, a.guestId).tableId === a.tableId);
  expect(kept.length / unaffected.length).toBeGreaterThanOrEqual(0.9);
  expect(locked).toHaveLength(7);
  for (const { guestId, tableId, seatNumber } of locked) expect(seatOf(second.assignments, guestId)).toMatchObject({ tableId, seatNumber, isLocked: true });
  for (const { id } of confirmed) expect(seatOf(second.assignments, id)).toBeDefined();
});

test('AC-14: every stored explanation is true and has a summary', async () => {
  const snapshot = await world.snapshot();
  expectExplained({ snapshot, assignments: second.assignments, baselineAssignments: first.assignments });
  // The first plan was made before the RSVP changes, and its seats are still shown with the reasons of that time.
  for (const { explanations, explanationSummary } of first.assignments) {
    expect(explanations.length).toBeGreaterThan(0);
    expect(explanationSummary).toEqual(expect.stringMatching(/\S/));
  }
});

test('AC-11: what the workflow passes on is always smaller than 8 KB', () => {
  expect(new Set(payloads.map((p) => p.name))).toEqual(new Set(['loadAndCheckFeasibility', 'optimizeAndStagePlan', 'verifyStagedPlan', 'finalizeJob']));
  expect(Math.max(...payloads.map((p) => p.bytes))).toBeLessThan(8 * 1024);
  // In fact it is much smaller, because it has only IDs, counts and outcome codes.
  expect(Math.max(...payloads.map((p) => p.bytes))).toBeLessThan(512);
});

describe('a manual swap', () => {
  test('keeps the plan valid and all 399 reasons true, and answers with the changed seats only', async () => {
    const { must, event, snapshot } = world;
    const data = await snapshot();
    const isPlain = (guestId) => {
      const guest = data.guests.find((g) => g.id === guestId);
      return !guest.requiresWheelchair && !guest.requiresWarmSeating && !data.relationships.some((r) => r.type === 'CONFLICT' && [r.guestIdA, r.guestIdB].includes(guestId));
    };
    const free = second.assignments.filter((a) => !a.isLocked && a.slotType === 'STANDARD' && isPlain(a.guestId));
    const [a, b] = [free[0], free.find((other) => other.tableId !== free[0].tableId)];
    const result = await must(200, 'POST', `${event}/plans/${second.plan.id}/adjustments`, { type: 'SWAP', guestIdA: a.guestId, guestIdB: b.guestId, planVersion: second.plan.version });
    expect(result.affectedTableIds).toEqual([a.tableId, b.tableId].sort());
    expect(result.updatedAssignments.length).toBeLessThanOrEqual(60);
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(64 * 1024);

    const after = await must(200, 'GET', `${event}/plans/active`);
    expect(seatOf(after.assignments, a.guestId)).toMatchObject({ tableId: b.tableId, seatNumber: b.seatNumber });
    expect(await violationsOf(after)).toEqual([]);
    expectExplained({ snapshot: data, assignments: after.assignments, baselineAssignments: first.assignments });
  });
});

test('the logs have no names and no notes', async () => {
  const { guests, families } = await world.snapshot();
  const { logs } = world.backend;
  expect(logs.length).toBeGreaterThan(20);
  expect(logs.filter((entry) => entry.omitted)).toEqual([]);
  const words = new Set(JSON.stringify(logs).split(/[^\p{L}]+/u));
  const personal = [...guests.flatMap((g) => [g.firstName, g.lastName, g.dietaryNotes]), ...families.map((f) => f.name)].filter(Boolean);
  expect(personal.filter((text) => text.split(/[^\p{L}]+/u).some((word) => word.length > 2 && words.has(word)))).toEqual([]);
});

test('deleting the event removes every one of its more than 1500 records', async () => {
  const { must, event, backend } = world;
  expect(backend.table.size()).toBeGreaterThan(1500);
  await must(202, 'DELETE', event);
  await backend.idle();
  expect(backend.table.size()).toBe(0);
});
