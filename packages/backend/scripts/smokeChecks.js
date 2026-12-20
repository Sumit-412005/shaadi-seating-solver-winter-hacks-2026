/**
 * The checks of the smoke tests. They know only an address and two users, so `npm run smoke:backend` (local,
 * data in memory) and `npm run smoke:aws` (deployed) ask both backends for the same behaviour.
 *
 * @typedef {Object} Target
 * @property {string} baseUrl
 * @property {{ planner: string, stranger: string }} tokens  Bearer tokens of two users.
 * @property {number} [pollMs]  Waiting time between two looks at a job.
 * @property {boolean} [hasGateway]  API Gateway refuses requests without sign-in before the backend sees them, with an answer of its own.
 * @property {(request: { method: string, path: string, status: number, ms: number }) => void} [onResponse]  For measurements.
 */
import { strict as assert } from 'node:assert';

const JOB_TIMEOUT_MS = 180_000;
const INDEX_LAG_LIMIT_MS = 10_000;

/** Counts and prints the steps. */
export function createReport() {
  let passed = 0;
  let failed = 0;
  return {
    /** One step. If it fails, the rest of its part is skipped, because the steps build on each other. */
    async step(name, run) {
      const start = performance.now();
      try {
        const result = await run();
        passed += 1;
        console.log(`  ok    ${name} (${(performance.now() - start).toFixed(0)} ms)`);
        return result;
      } catch (error) {
        failed += 1;
        error.isReported = true;
        console.log(`  FAIL  ${name}\n        ${error.message.replaceAll('\n', '\n        ')}`);
        throw error;
      }
    },
    /** One part: a title and steps. An error ends the part and not the test. */
    async part(title, run) {
      console.log(title);
      try {
        await run();
      } catch (error) {
        if (error.isReported) return;
        failed += 1;
        console.log(`  FAIL  ${error.stack}`);
      }
    },
    /** @returns {number} Exit code. */
    finish() {
      console.log(`\n${passed} steps passed, ${failed} failed.`);
      return failed === 0 ? 0 : 1;
    },
  };
}

/**
 * Calls that insist on a status and return the body.
 * @param {Target} target
 */
export function createClient({ baseUrl, tokens, hasGateway = false, onResponse = () => {} }) {
  const call = async (status, method, path, { body, token = tokens.planner } = {}) => {
    const start = performance.now();
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    onResponse({ method, path, status: response.status, ms: performance.now() - start });
    assert.equal(response.status, status, `${method} ${path} answered ${response.status} instead of ${status}: ${text.slice(0, 300)}`);
    return text === '' ? null : JSON.parse(text);
  };
  /** A request that must be refused with this status and error code. */
  const refused = async (status, code, method, path, options) => {
    const { error } = await call(status, method, path, options);
    assert.equal(error.code, code);
    assert.ok(error.requestId, 'The error has no request ID.');
    return error;
  };
  return {
    get: (path, options) => call(200, 'GET', path, options),
    post: (path, body, status = 200) => call(status, 'POST', path, { body }),
    patch: (path, body) => call(200, 'PATCH', path, { body }),
    refused,
    /** A request without a valid sign-in. */
    async unauthenticated(method, path, token) {
      if (!hasGateway) return void (await refused(401, 'UNAUTHENTICATED', method, path, { token }));
      assert.deepEqual(await call(401, method, path, { token }), { message: 'Unauthorized' });
    },
    call,
  };
}

/** The list of events comes from an index of the database, which may follow a change a moment later. */
async function checkEventList({ get }, expectedIds) {
  const end = Date.now() + INDEX_LAG_LIMIT_MS;
  for (;;) {
    const ids = (await get('/events')).events.map((e) => e.id);
    if (ids.join() === expectedIds.join() || Date.now() > end) return assert.deepEqual(ids, expectedIds);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/** Start a job and poll it as the web app will. @returns {Promise<any>} The job when it has ended. */
export async function runJob({ get, post }, event, path, options = {}, pollMs = 25) {
  const { job } = await post(`${event}/${path}`, options, 202);
  assert.equal(job.status, 'QUEUED');
  const end = Date.now() + JOB_TIMEOUT_MS;
  while (Date.now() < end) {
    const { job: current } = await get(`${event}/jobs/${job.id}`);
    if (!['QUEUED', 'VALIDATING', 'RUNNING', 'VERIFYING'].includes(current.status)) return current;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  throw new Error(`Job ${job.id} did not end within ${JOB_TIMEOUT_MS / 1000} s.`);
}

const seatOf = (assignments, guest) => assignments.find((a) => a.guestId === guest.id);

/** Every guest has one seat, no seat is used twice, and every seat has its reasons. */
export function checkSeating({ plan, assignments }, guestIds) {
  assert.deepEqual(assignments.map((a) => a.guestId).sort(), [...guestIds].sort(), 'The seated guests are not the confirmed guests.');
  assert.equal(new Set(assignments.map((a) => `${a.tableId} ${a.seatNumber}`)).size, assignments.length, 'A seat is used twice.');
  for (const a of assignments) assert.ok(a.explanations.length > 0 && a.explanationSummary, `Guest ${a.guestId} has no explanation.`);
  assert.equal(plan.validationSummary.isValid, true);
  assert.equal(plan.validationSummary.violationCount, 0);
}

/** Everything a planner does with a small event that starts empty. @param {Target} target @param {ReturnType<typeof createReport>} report */
export async function checkSmallEvent(target, { step }) {
  const api = createClient(target);
  const { get, post, patch, refused, unauthenticated, call } = api;

  await step('health check, without sign-in', async () => assert.equal((await get('/health', { token: null })).status, 'ok'));
  await step('requests without a valid token are refused', async () => {
    await unauthenticated('GET', '/events', null);
    await unauthenticated('GET', '/events', 'wrong-token');
  });
  await step('a new user has no events', () => checkEventList(api, []));

  const event = await step('create an event', async () => {
    const { event: created } = await post('/events', { name: 'Smoke test', eventDate: '2026-12-20' }, 201);
    await checkEventList(api, [created.id]);
    return `/events/${created.id}`;
  });
  await step('another user cannot see it', () => refused(403, 'FORBIDDEN', 'GET', event, { token: target.tokens.stranger }));
  await step('invalid input is refused', async () => {
    await refused(422, 'INPUT_INVALID', 'POST', `${event}/guests`, { body: { firstName: '' } });
    await refused(422, 'INPUT_INVALID', 'POST', `${event}/tables`, { body: { label: 'Table', capacity: 0 } });
  });

  const data = await step('add a family, guests, tables and relationships', async () => {
    const { family } = await post(`${event}/families`, { name: 'Rao', side: 'BRIDE' }, 201);
    const guest = async (firstName, fields) => (await post(`${event}/guests`, { firstName, ...fields }, 201)).guest;
    const grandmother = await guest('Amala', { familyId: family.id, requiresWheelchair: true, requiresWarmSeating: true });
    const bina = await guest('Bina', { familyId: family.id });
    const jay = await guest('Jay');
    const kavi = await guest('Kavi');
    const late = await guest('Hema', { familyId: family.id, rsvpStatus: 'PENDING' });
    const warm = (await post(`${event}/tables`, { label: 'Fireplace', capacity: 4, zone: 'WARM', wheelchairSlots: 1 }, 201)).table;
    const middle = (await post(`${event}/tables`, { label: 'Middle', capacity: 4 }, 201)).table;
    await post(`${event}/relationships`, { guestIdA: jay.id, guestIdB: kavi.id, type: 'CONFLICT' }, 201);
    await post(`${event}/relationships`, { guestIdA: bina.id, guestIdB: jay.id, type: 'FRIEND', priority: 2 }, 201);
    return { grandmother, bina, jay, kavi, late, warm, middle };
  });
  await step('change a guest, and refuse the same change of an outdated version', async () => {
    const path = `${event}/guests/${data.jay.id}`;
    const { guest } = await patch(path, { version: data.jay.version, preferredZone: 'NEUTRAL' });
    assert.equal(guest.preferredZone, 'NEUTRAL');
    await refused(409, 'VERSION_CONFLICT', 'PATCH', path, { body: { version: data.jay.version, preferredZone: 'WARM' } });
  });
  await step('the guests fit', async () => assert.equal((await post(`${event}/feasibility`)).report.outcome, 'FEASIBLE'));

  const draft = await step('an optimization job stores a valid, explained plan', async () => {
    const job = await runJob(api, event, 'optimize', {}, target.pollMs);
    assert.equal(job.status, 'SUCCEEDED');
    const result = await get(`${event}/plans/${job.resultPlanId}`);
    assert.equal(result.plan.status, 'DRAFT');
    checkSeating(result, [data.grandmother.id, data.bina.id, data.jay.id, data.kavi.id]);
    const seat = seatOf(result.assignments, data.grandmother);
    assert.deepEqual([seat.tableId, seat.slotType], [data.warm.id, 'WHEELCHAIR']);
    assert.notEqual(seatOf(result.assignments, data.jay).tableId, seatOf(result.assignments, data.kavi).tableId);
    return result;
  });
  const first = await step('activate the plan', async () => {
    await post(`${event}/plans/${draft.plan.id}/activate`, { planVersion: draft.plan.version });
    const active = await get(`${event}/plans/active`);
    assert.equal(active.plan.status, 'ACTIVE');
    assert.deepEqual(active.assignments, draft.assignments);
    return active;
  });
  await step('a late RSVP makes the plan outdated', async () => {
    const { impact } = await post(`${event}/guests/rsvp`, { updates: [{ guestId: data.late.id, rsvpStatus: 'CONFIRMED', version: data.late.version }] });
    assert.deepEqual(impact.guestsToSeat, [data.late.id]);
    const review = await post(`${event}/plans/${first.plan.id}/validate`);
    assert.deepEqual([review.isValid, review.isStale], [false, true]);
  });
  const second = await step('re-optimize incrementally and activate', async () => {
    const job = await runJob(api, event, 'reoptimize', { activateOnSuccess: true }, target.pollMs);
    assert.equal(job.status, 'SUCCEEDED');
    const active = await get(`${event}/plans/active`);
    assert.equal(active.plan.id, job.resultPlanId);
    assert.equal(active.plan.sourceMode, 'INCREMENTAL');
    checkSeating(active, [data.grandmother.id, data.bina.id, data.jay.id, data.kavi.id, data.late.id]);
    assert.equal((await get(`${event}/plans/${active.plan.id}/diff`)).summary.added, 1);
    assert.equal((await get(`${event}/plans/${first.plan.id}`)).plan.status, 'ARCHIVED');
    return active;
  });
  await step('lock a seat, refuse to move its guest, unlock it', async () => {
    const path = `${event}/plans/${second.plan.id}/adjustments`;
    const { guestId } = seatOf(second.assignments, data.grandmother);
    const { planVersion } = await post(path, { type: 'TOGGLE_LOCK', guestId, planVersion: second.plan.version });
    await refused(409, 'SEAT_LOCKED', 'POST', path, { body: { type: 'SWAP', guestIdA: guestId, guestIdB: data.bina.id, planVersion } });
    await post(path, { type: 'TOGGLE_LOCK', guestId, planVersion });
  });
  await step('refuse a move that breaks a rule, accept one that does not', async () => {
    const { plan, assignments } = await get(`${event}/plans/active`);
    const path = `${event}/plans/${plan.id}/adjustments`;
    const free = (table) => [4, 3, 2, 1].find((n) => !assignments.some((a) => a.tableId === table.id && a.seatNumber === n));
    const error = await refused(422, 'HARD_CONSTRAINT_VIOLATION', 'POST', path, {
      body: { type: 'MOVE', guestId: data.grandmother.id, toTableId: data.middle.id, toSeatNumber: free(data.middle), planVersion: plan.version },
    });
    assert.ok(error.details.some((d) => d.constraintId === 'HC-04'), JSON.stringify(error.details));
    const table = seatOf(assignments, data.bina).tableId === data.warm.id ? data.middle : data.warm;
    const moved = await post(path, { type: 'MOVE', guestId: data.bina.id, toTableId: table.id, toSeatNumber: free(table), planVersion: plan.version });
    assert.equal(seatOf(moved.updatedAssignments, data.bina).tableId, table.id);
    assert.equal((await post(`${event}/plans/${plan.id}/validate`)).isValid, true);
  });
  await step('the history has every step', async () => {
    const { entries } = await get(`${event}/history`);
    assert.deepEqual(entries.map((e) => e.action), ['MANUAL_MOVE', 'SEAT_LOCK_TOGGLED', 'SEAT_LOCK_TOGGLED', 'PLAN_ACTIVATED', 'PLAN_REOPTIMIZED', 'RSVP_UPDATED', 'PLAN_ACTIVATED', 'PLAN_GENERATED']);
  });
  await step('too many guests are reported as infeasible, with the missing seats', async () => {
    for (const firstName of ['Lata', 'Mohan', 'Nila', 'Om']) await post(`${event}/guests`, { firstName }, 201);
    const job = await runJob(api, event, 'optimize', {}, target.pollMs);
    assert.equal(job.status, 'INFEASIBLE');
    const blocker = job.feasibilityReport.blockers.find((b) => b.check === 'F1');
    assert.deepEqual([blocker.required, blocker.available, blocker.deficit], [9, 8, 1]);
    assert.equal(job.resultPlanId, null);
  });
  await step('delete the event', async () => {
    await call(202, 'DELETE', event);
    await refused(404, 'NOT_FOUND', 'GET', event);
    await checkEventList(api, []);
  });
}

/** The late change of `AC-06`: five guests of the sample wedding decline, and a family of four is coming after all. */
export async function changeRsvps({ post }, event, guests) {
  const declined = guests.filter((g) => g.rsvpStatus === 'CONFIRMED').filter((_, i) => i % 75 === 5).slice(0, 5);
  const family = [...Map.groupBy(guests.filter((g) => g.rsvpStatus === 'PENDING' && g.familyId), (g) => g.familyId).values()].find((members) => members.length === 4);
  const update = (rsvpStatus) => ({ id, version }) => ({ guestId: id, rsvpStatus, version });
  const { impact } = await post(`${event}/guests/rsvp`, { updates: [...declined.map(update('DECLINED')), ...family.map(update('CONFIRMED'))] });
  assert.deepEqual([impact.seatsToRelease.length, impact.guestsToSeat.length], [5, 4]);
}

/** The 400-guest sample wedding, with an active plan. @param {Target} target @param {ReturnType<typeof createReport>} report @param {string} eventId */
export async function checkSampleWedding(target, { step }, eventId) {
  const api = createClient(target);
  const { get, post, patch, refused } = api;
  const event = `/events/${eventId}`;

  await step('the sample event has 440 guests, 48 tables and an active plan', async () => {
    const { summary } = await get(`${event}/summary`);
    assert.deepEqual([summary.guests.totalGuests, summary.guests.confirmedCount, summary.guests.pendingCount, summary.guests.declinedCount], [440, 400, 24, 16]);
    assert.equal((await get(`${event}/tables`)).tables.length, 48);
    assert.ok(summary.activePlan);
  });
  const { guests } = await get(`${event}/guests`);
  const confirmedIds = (list) => list.filter((g) => g.rsvpStatus === 'CONFIRMED').map((g) => g.id);
  const first = await step('the active plan seats all 400 confirmed guests by the rules', async () => {
    const active = await get(`${event}/plans/active`);
    checkSeating(active, confirmedIds(guests));
    const review = await post(`${event}/plans/${active.plan.id}/validate`);
    assert.deepEqual([review.isValid, review.isStale, review.violations], [true, false, []]);
    return active;
  });
  await step('five guests decline and a family of four is coming', () => changeRsvps(api, event, guests));
  await step('incremental re-optimization seats 399 guests and keeps at least 90% in place', async () => {
    const job = await runJob(api, event, 'reoptimize', { activateOnSuccess: true }, target.pollMs);
    assert.equal(job.status, 'SUCCEEDED');
    const second = await get(`${event}/plans/active`);
    assert.equal(second.plan.id, job.resultPlanId);
    checkSeating(second, confirmedIds((await get(`${event}/guests`)).guests));
    const tables = new Map(first.assignments.map((a) => [a.guestId, a.tableId]));
    const both = second.assignments.filter((a) => tables.has(a.guestId));
    const kept = both.filter((a) => tables.get(a.guestId) === a.tableId).length;
    assert.equal(both.length, 395);
    assert.ok(kept / both.length >= 0.9, `Only ${kept} of ${both.length} guests stayed at their table.`);
  });
  await step('the difference of both plans names the 4 new, the 5 released and the moved guests', async () => {
    const { plan } = await get(`${event}/plans/active`);
    const { summary } = await get(`${event}/plans/${plan.id}/diff`);
    assert.deepEqual([summary.added, summary.removed], [4, 5]);
    assert.ok(summary.moved <= 39, `${summary.moved} guests moved.`);
  });
  await step('swap two guests by hand, and the plan stays valid', async () => {
    const { plan, assignments } = await get(`${event}/plans/active`);
    const { relationships } = await get(`${event}/relationships`);
    const inConflict = new Set(relationships.filter((r) => r.type === 'CONFLICT').flatMap((r) => [r.guestIdA, r.guestIdB]));
    const plain = new Set(guests.filter((g) => !g.requiresWheelchair && !g.requiresWarmSeating && !inConflict.has(g.id)).map((g) => g.id));
    const free = assignments.filter((a) => a.slotType === 'STANDARD' && plain.has(a.guestId));
    const [a, b] = [free[0], free.find((other) => other.tableId !== free[0].tableId)];
    const { updatedAssignments } = await post(`${event}/plans/${plan.id}/adjustments`, { type: 'SWAP', guestIdA: a.guestId, guestIdB: b.guestId, planVersion: plan.version });
    assert.deepEqual([seatOf(updatedAssignments, { id: a.guestId }).tableId, seatOf(updatedAssignments, { id: b.guestId }).tableId], [b.tableId, a.tableId]);
    await refused(409, 'VERSION_CONFLICT', 'POST', `${event}/plans/${plan.id}/adjustments`, { body: { type: 'SWAP', guestIdA: a.guestId, guestIdB: b.guestId, planVersion: plan.version } });
    assert.equal((await post(`${event}/plans/${plan.id}/validate`)).isValid, true);
  });
  await step('a valid plan from older data becomes active only with explicit consent', async () => {
    const job = await runJob(api, event, 'reoptimize', {}, target.pollMs);
    assert.equal(job.status, 'SUCCEEDED');
    const pending = (await get(`${event}/guests`)).guests.find((g) => g.rsvpStatus === 'PENDING');
    await patch(`${event}/guests/${pending.id}`, { version: pending.version, preferredZone: pending.preferredZone === 'WARM' ? 'NEUTRAL' : 'WARM' });
    const path = `${event}/plans/${job.resultPlanId}/activate`;
    await refused(409, 'PLAN_STALE', 'POST', path, { body: {} });
    await post(path, { acceptStale: true });
    assert.equal((await get(`${event}/plans/active`)).plan.id, job.resultPlanId);
  });
}
