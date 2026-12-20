/**
 * Times of the backend with the 400-guest sample wedding: `npm run measure:backend [-- <rounds>]`.
 *
 * Every round plays the same story on a new event, through the API handler and the workflow tasks that
 * will run in AWS, but in one process and on the table **in memory**. So the times are the computing time
 * of the backend on this computer. They include neither a network nor DynamoDB, Lambda or Step Functions.
 * The number of table requests per operation does not depend on the computer: it tells how often the
 * operation will have to wait for DynamoDB.
 *
 * Every result is checked, and the script ends with 1 if one of them is wrong.
 */
import { strict as assert } from 'node:assert';
import os from 'node:os';
import { createInMemoryTable, createRepositories } from '@shaadi/persistence';
import { validatePlan } from '@shaadi/validator';
import { createLocalClient } from '../src/local/httpEvent.js';
import { createLocalBackend } from '../src/local/localBackend.js';
import { createLogger } from '../src/utils/logger.js';

const ROUNDS = Number(process.argv[2] ?? 20);
const WARM_UP_ROUNDS = 3;
assert.ok(Number.isInteger(ROUNDS) && ROUNDS > 0, 'The number of rounds must be a positive integer.');

const READS = new Set(['get', 'query', 'count']);
const WRITES = new Set(['write', 'transact', 'batchWrite']);
const requests = { reads: 0, writes: 0 };

/** @type {Map<string, Array<{ ms: number, reads?: number, writes?: number, bytes?: number }>>} */
const samples = new Map();
let isWarm = false;

function record(name, sample) {
  if (!isWarm) return;
  if (!samples.has(name)) samples.set(name, []);
  samples.get(name).push(sample);
}

/** Measure an operation. Nothing else runs in this process meanwhile. */
async function measure(name, run) {
  const before = { ...requests };
  const start = performance.now();
  const result = await run();
  const ms = performance.now() - start;
  record(name, { ms, reads: requests.reads - before.reads, writes: requests.writes - before.writes, bytes: result?.bytes });
  return result;
}

const counted = (table) =>
  Object.fromEntries(
    Object.entries(table).map(([name, method]) => [
      name,
      (...args) => {
        if (READS.has(name)) requests.reads += 1;
        if (WRITES.has(name)) requests.writes += 1;
        return method(...args);
      },
    ]),
  );

const repositories = createRepositories({ table: counted(createInMemoryTable()) });
const backend = createLocalBackend({ repositories, logger: createLogger({ level: 'error' }) });

// The parts of a job are measured inside the job, where they run.
let jobKind = '';
for (const [name, task] of Object.entries(backend.tasks)) backend.tasks[name] = (input) => measure(`${jobKind}: task ${name}`, () => task(input));
const { stageHeader, stageAssignments } = repositories.plans;
let stagingMs = 0;
const addStagingTime = (method) => async (...args) => {
  const start = performance.now();
  const result = await method(...args);
  stagingMs += performance.now() - start;
  return result;
};
repositories.plans.stageHeader = addStagingTime(stageHeader);
repositories.plans.stageAssignments = addStagingTime(stageAssignments);

const client = createLocalClient(backend.api, { sub: 'planner' });

/** Make a request, measure it under this name (if any) and insist on the status. */
async function call(name, status, method, url, body) {
  const request = async () => {
    const response = await client(method, url, body);
    assert.equal(response.status, status, `${method} ${url}: ${JSON.stringify(response.body)?.slice(0, 300)}`);
    return { ...response, bytes: response.body === null ? 0 : Buffer.byteLength(JSON.stringify(response.body)) };
  };
  return (await (name ? measure(name, request) : request())).body;
}

/** A job from the request until its result is stored. */
async function runJob(name, event, path) {
  jobKind = name;
  stagingMs = 0;
  const { job } = await measure(name, async () => {
    const started = await call(null, 202, 'POST', `${event}/${path}`, {});
    await backend.idle();
    return started;
  });
  const { job: done } = await call('Read a job (polling)', 200, 'GET', `${event}/jobs/${job.id}`);
  assert.equal(done.status, 'SUCCEEDED');
  record(`${name}: store the plan and its seats`, { ms: stagingMs });
  const { plan } = await call(null, 200, 'GET', `${event}/plans/${done.resultPlanId}`);
  record(`${name}: solver`, { ms: plan.solverRun.computeMs });
  return plan.id;
}

async function checkPlan(eventId, planId, guestCount) {
  const snapshot = await repositories.events.loadSnapshot(eventId);
  const assignments = await repositories.plans.getAssignments(planId);
  assert.equal(assignments.length, guestCount);
  assert.deepEqual(validatePlan({ snapshot, assignments, mode: 'FULL' }).violations, []);
  return { snapshot, assignments };
}

const stats = { scores: [], kept: [], records: 0 };

async function round() {
  const { event: created } = await call('Create an event', 201, 'POST', '/events', { name: 'Measurement', eventDate: '2026-12-20' });
  const event = `/events/${created.id}`;
  await call('Import the sample wedding', 200, 'POST', `${event}/import/sample`);
  const snapshot = await measure('Load the snapshot (repository)', () => repositories.events.loadSnapshot(created.id));
  assert.deepEqual([snapshot.guests.length, snapshot.tables.length, snapshot.families.length, snapshot.relationships.length], [440, 48, 69, 141]);
  await call('Event summary', 200, 'GET', `${event}/summary`);

  const { guests } = await call('List 440 guests', 200, 'GET', `${event}/guests`);
  const { guest } = await call('Create a guest', 201, 'POST', `${event}/guests`, { firstName: 'Extra', rsvpStatus: 'PENDING' });
  await call('Update a guest', 200, 'PATCH', `${event}/guests/${guest.id}`, { version: guest.version, preferredZone: 'WARM' });
  await call('Delete a guest', 204, 'DELETE', `${event}/guests/${guest.id}`);
  await call('List 48 tables', 200, 'GET', `${event}/tables`);
  const { table } = await call('Create a table', 201, 'POST', `${event}/tables`, { label: 'Extra', capacity: 8 });
  await call('Update a table', 200, 'PATCH', `${event}/tables/${table.id}`, { version: table.version, capacity: 10 });
  await call('Delete a table', 204, 'DELETE', `${event}/tables/${table.id}`);
  await call('Feasibility report', 200, 'POST', `${event}/feasibility`);

  const firstId = await runJob('FULL job', event, 'optimize');
  const first = await checkPlan(created.id, firstId, 400);
  const { plan } = await call('Read a plan with 400 seats', 200, 'GET', `${event}/plans/${firstId}`);
  stats.scores.push(plan.scoreBreakdown.total);
  await call('Validate a plan', 200, 'POST', `${event}/plans/${firstId}/validate`);
  await call('Activate a plan', 200, 'POST', `${event}/plans/${firstId}/activate`);

  // `AC-06`: five guests decline, and a pending family of four is coming.
  const declined = guests.filter((g) => g.rsvpStatus === 'CONFIRMED').filter((_, i) => i % 75 === 5).slice(0, 5);
  const family = [...Map.groupBy(guests.filter((g) => g.rsvpStatus === 'PENDING' && g.familyId), (g) => g.familyId).values()].find((members) => members.length === 4);
  const update = (rsvpStatus) => ({ id, version }) => ({ guestId: id, rsvpStatus, version });
  const start = performance.now();
  await call('RSVP batch (9 guests)', 200, 'POST', `${event}/guests/rsvp`, { updates: [...declined.map(update('DECLINED')), ...family.map(update('CONFIRMED'))] });
  const secondId = await runJob('INCREMENTAL job', event, 'reoptimize');
  await call('Activate a plan', 200, 'POST', `${event}/plans/${secondId}/activate`);
  record('RSVP batch to new active plan', { ms: performance.now() - start });
  const second = await checkPlan(created.id, secondId, 399);
  const oldTable = new Map(first.assignments.map((a) => [a.guestId, a.tableId]));
  const inBoth = second.assignments.filter((a) => oldTable.has(a.guestId));
  stats.kept.push(inBoth.filter((a) => oldTable.get(a.guestId) === a.tableId).length / inBoth.length);
  await call('Difference of two plans', 200, 'GET', `${event}/plans/${secondId}/diff`);

  // Two guests without needs or conflicts, so that every swap between them is allowed.
  const inConflict = new Set(snapshot.relationships.filter((r) => r.type === 'CONFLICT').flatMap((r) => [r.guestIdA, r.guestIdB]));
  const isPlain = new Set(snapshot.guests.filter((g) => !g.requiresWheelchair && !g.requiresWarmSeating && !inConflict.has(g.id)).map((g) => g.id));
  const plain = second.assignments.filter((a) => a.slotType === 'STANDARD' && isPlain.has(a.guestId));
  const [a, b] = [plain[0], plain.find((other) => other.tableId !== plain[0].tableId)];
  const adjustments = `${event}/plans/${secondId}/adjustments`;
  const swapped = await call('Swap two guests by hand', 200, 'POST', adjustments, { type: 'SWAP', guestIdA: a.guestId, guestIdB: b.guestId, planVersion: 1 });
  await call('Lock a seat', 200, 'POST', adjustments, { type: 'TOGGLE_LOCK', guestId: a.guestId, planVersion: swapped.planVersion });
  await checkPlan(created.id, secondId, 399);
  await call('Read the history', 200, 'GET', `${event}/history`);

  await measure('Delete the event and all its records', async () => {
    await call(null, 202, 'DELETE', event);
    await backend.idle();
  });
}

for (let i = 0; i < WARM_UP_ROUNDS; i++) await round();
isWarm = true;
stats.scores = [];
stats.kept = [];
for (let i = 0; i < ROUNDS; i++) await round();

const sorted = (values) => [...values].sort((a, b) => a - b);
/** Nearest rank. */
const quantile = (values, q) => sorted(values)[Math.max(1, Math.ceil(q * values.length)) - 1];
const median = (values) => (quantile(values, 0.5) + sorted(values)[Math.floor(values.length / 2)]) / 2;
const same = (list, name) => {
  const values = [...new Set(list.map((sample) => sample[name]))].filter((value) => value !== undefined);
  return values.length === 0 ? '' : values.length === 1 ? String(values[0]) : `${Math.min(...values)}-${Math.max(...values)}`;
};

console.log(`Backend with the 400-guest sample wedding, ${ROUNDS} rounds after ${WARM_UP_ROUNDS} warm-up rounds`);
console.log(`Node ${process.version}, ${os.type()} ${os.release()} ${process.arch}, ${os.cpus()[0]?.model.trim()}`);
console.log('In one process, table in memory: no network, no DynamoDB, no Lambda.\n');
const header = ['Operation', 'median ms', 'p95 ms', 'max ms', 'reads', 'writes', 'response KB'];
const rows = [...samples].map(([name, list]) => {
  const times = list.map((sample) => sample.ms);
  const bytes = list.map((sample) => sample.bytes).filter(Boolean);
  return [name, ...[median(times), quantile(times, 0.95), Math.max(...times)].map((ms) => ms.toFixed(2)), same(list, 'reads'), same(list, 'writes'), bytes.length > 0 ? (median(bytes) / 1024).toFixed(1) : ''];
});
const widths = header.map((title, i) => Math.max(title.length, ...rows.map((row) => row[i].length)));
for (const row of [header, ...rows]) console.log(row.map((cell, i) => (i === 0 ? cell.padEnd(widths[i]) : cell.padStart(widths[i]))).join('  '));
console.log(`\nScore of the FULL plans: median ${median(stats.scores).toFixed(2)} (${Math.min(...stats.scores).toFixed(2)}-${Math.max(...stats.scores).toFixed(2)})`);
console.log(`Guests that stayed at their table in the INCREMENTAL plans: at least ${(100 * Math.min(...stats.kept)).toFixed(2)}% in every round`);
console.log(`Memory of the process: ${(process.memoryUsage.rss() / 1024 / 1024).toFixed(0)} MiB now, ${(process.resourceUsage().maxRSS / 1024).toFixed(0)} MiB at most`);
console.log('Every plan was complete and had no violation of a hard constraint.');
