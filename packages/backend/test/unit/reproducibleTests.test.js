/** The tests themselves: the same test must see the same IDs and the same seating in every run. */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { createTestBackend, createTestIds, createWorld } from '../helpers/backend.js';

/** Everything that a test can read after a few typical steps. */
async function storedData(options) {
  const world = await createWorld({ backend: createTestBackend(options) });
  const { plan, assignments } = await world.activatePlan();
  await world.setRsvp({ g11: 'CONFIRMED' });
  const job = await world.runJob('reoptimize');
  return { plan, assignments, job: { ...job, diagnostics: null }, snapshot: await world.snapshot(), history: await world.history() };
}

/** Plans without the measured computing time, the only value that differs between two runs. */
const withoutTimings = (data) => JSON.parse(JSON.stringify(data, (key, value) => (key === 'computeMs' ? undefined : value)));

test('two backends give the same IDs, seats and history, and share nothing', async () => {
  const first = withoutTimings(await storedData());
  expect(withoutTimings(await storedData())).toEqual(first);
  // The ULID of 2026-12-18T10:00:00Z with no random bits, so it is also the same on every computer.
  expect(first.snapshot.event.id).toBe('evt_01MA49G7800000000000000000');
});

test('another seed gives other IDs, also for all that is derived from them', async () => {
  const [a, b] = [await storedData(), await storedData({ newId: createTestIds(1) })];
  const ids = ({ plan, snapshot, history }) => [plan, snapshot.event, ...snapshot.guests, ...history].map(({ id }) => id);
  expect(ids(a).filter((id) => ids(b).includes(id))).toEqual([]);
});

test('a generator counts for itself', () => {
  const [a, b] = [createTestIds(), createTestIds()];
  const [first, second] = [a('gst'), a('gst')];
  expect(second > first).toBe(true);
  expect(b('gst')).toBe(first);
});

test('without a test generator, the IDs of two backends differ', () => {
  const script = `
    const { createLocalBackend } = await import(${JSON.stringify(new URL('../../src/local/localBackend.js', import.meta.url).href)});
    const { createLocalClient } = await import(${JSON.stringify(new URL('../../src/local/httpEvent.js', import.meta.url).href)});
    const ids = [];
    for (let i = 0; i < 2; i++) {
      const call = createLocalClient(createLocalBackend({ clock: () => 1_700_000_000_000, logger: { info() {}, error() {}, warn() {}, debug() {} } }).api, { sub: 'planner' });
      ids.push((await call('POST', '/events', { name: 'Wedding', eventDate: '2026-12-20' })).body.event.id);
    }
    console.log(JSON.stringify(ids));`;
  const { stdout, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', cwd: fileURLToPath(new URL('.', import.meta.url)) });
  expect(stderr).toBe('');
  const [a, b] = JSON.parse(stdout);
  expect(a).not.toBe(b);
});
