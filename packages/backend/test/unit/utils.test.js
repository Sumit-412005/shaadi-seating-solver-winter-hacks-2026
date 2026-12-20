import { isValidEntityId } from '@shaadi/domain';
import { createInMemoryTable, createRepositories } from '@shaadi/persistence';
import { describe, expect, test } from 'vitest';
import * as backend from '../../src/index.js';
import { readLocalUsers, userOf } from '../../src/local/localAuth.js';
import { capReport } from '../../src/utils/capReport.js';
import { createIdGenerator } from '../../src/utils/ids.js';
import { createLogger } from '../../src/utils/logger.js';

describe('IDs', () => {
  test('sort in the order in which they were made, within one millisecond and when the clock goes back', () => {
    const times = [5000, 5000, 5000, 4000, 4999, 5001, 5001, 1];
    let i = 0;
    const newId = createIdGenerator({ clock: () => times[i++] });
    const ids = times.map(() => newId('his'));
    expect(ids).toEqual([...ids].sort());
    expect(new Set(ids).size).toBe(times.length);
    for (const id of ids) expect(isValidEntityId(id, 'his'), id).toBe(true);
  });

  test('keep their order when the random part is as large as it can be', () => {
    const newId = createIdGenerator({ clock: () => 5000, randomBytes: () => new Uint8Array(10).fill(0xff) });
    const ids = Array.from({ length: 300 }, () => newId('his'));
    expect(ids).toEqual([...ids].sort());
    expect(new Set(ids).size).toBe(300);
  });
});

describe('reports that are too large', () => {
  const report = (n) => ({ outcome: 'INFEASIBLE', blockers: [{ check: 'F7', guestIds: Array.from({ length: n }, (_, i) => `gst_${String(i).padStart(26, '0')}`) }], note: null });
  const bytes = (value) => Buffer.byteLength(JSON.stringify(value));

  test('a report that fits is not touched', () => {
    const small = report(3);
    expect(capReport(small, 1000)).toBe(small);
    expect(capReport(null, 10)).toBeNull();
  });

  test('lists are shortened only as much as needed, and their real length is kept', () => {
    const large = report(1000);
    for (const [maxBytes, kept] of [[10_000, 200], [5000, 50], [1000, 20], [400, 5], [200, 1]]) {
      const capped = capReport(large, maxBytes);
      expect(bytes(capped)).toBeLessThanOrEqual(maxBytes);
      expect(capped).toMatchObject({ outcome: 'INFEASIBLE', note: null, truncatedLists: { 'blockers[0].guestIds': 1000 } });
      expect(capped.blockers[0].guestIds).toEqual(large.blockers[0].guestIds.slice(0, kept));
    }
    expect(large.blockers[0].guestIds).toHaveLength(1000);
  });

  test('a report that is too large without its lists is a programming error', () => {
    expect(() => capReport({ text: 'x'.repeat(500) }, 100)).toThrow(expect.objectContaining({ name: 'InternalInvariantError' }));
  });
});

describe('logs', () => {
  const logging = (options) => {
    const lines = [];
    return { lines, logger: createLogger({ write: (line) => lines.push(JSON.parse(line)), now: () => 'now', ...options }) };
  };

  test('only listed fields with plain values get in; of others, only the name', () => {
    const { lines, logger } = logging();
    logger.info('Guest changed.', { eventId: 'evt_1', statusCode: 200, firstName: 'Asha', guest: { firstName: 'Asha' }, code: { firstName: 'Asha' }, jobId: undefined, planId: null });
    expect(lines).toEqual([{ time: 'now', level: 'info', message: 'Guest changed.', eventId: 'evt_1', statusCode: 200, planId: null, omitted: ['firstName', 'guest', 'code'] }]);
  });

  test('entries below the level are dropped, and long texts are cut', () => {
    const { lines, logger } = logging({ level: 'warn' });
    logger.debug('a');
    logger.info('b');
    logger.warn('c');
    logger.error('d', { errorMessage: 'x'.repeat(10_000) });
    expect(lines.map((line) => line.message)).toEqual(['c', 'd']);
    expect(lines[1].errorMessage).toHaveLength(4000);
    const silent = logging({ level: 'silent' });
    silent.logger.error('e');
    expect(silent.lines).toEqual([]);
  });
});

describe('putting the application together', () => {
  const repositories = createRepositories({ table: createInMemoryTable() });
  const logger = createLogger({ level: 'silent' });
  const ports = { repositories, logger, workflow: { start: async () => {} }, cleanup: { request: async () => {} } };

  test('works with the repositories of the persistence package', () => {
    expect(backend.createApi(ports)).toEqual(expect.any(Function));
    expect(Object.keys(backend.createWorkflowTasks({ repositories, logger }))).toEqual(['loadAndCheckFeasibility', 'optimizeAndStagePlan', 'verifyStagedPlan', 'finalizeJob', 'markJobFailed']);
    expect(backend.createEventCleanup({ repositories, logger })).toEqual(expect.any(Function));
  });

  test.each([
    ['no repositories', { repositories: undefined }, 'The port "events" lacks: get, create,'],
    ['a repository without a method', { repositories: { ...repositories, plans: { ...repositories.plans, abandon: undefined } } }, 'The port "plans" lacks: abandon.'],
    ['no workflow', { workflow: undefined }, 'The port "workflow" lacks: start.'],
    ['no cleanup', { cleanup: {} }, 'The port "cleanup" lacks: request.'],
  ])('%s is an error at once, not at the first request', (_label, replaced, message) => {
    expect(() => backend.createApi({ ...ports, ...replaced })).toThrow(message);
  });

  test('the package does not offer its development parts: the in-memory backend and the sign-in with fixed tokens', () => {
    expect(Object.keys(backend).sort()).toEqual(['ApiError', 'callerFromJwtClaims', 'createApi', 'createEventCleanup', 'createLogger', 'createWorkflowTasks']);
  });
});

describe('users of the local server', () => {
  test('come from the setting, one token each', () => {
    const users = readLocalUsers('first-token:asha, second-token:bela');
    expect([...users]).toEqual([['first-token', 'asha'], ['second-token', 'bela']]);
    expect(userOf(users, 'Bearer second-token')).toBe('bela');
    for (const header of [undefined, '', 'Bearer', 'Bearer ', 'first-token', 'Basic first-token', 'Bearer first-token extra', 'Bearer first', 'Bearer __proto__']) {
      expect(userOf(users, header), String(header)).toBeUndefined();
    }
  });

  test('without a setting there is one user, with a random token', () => {
    const [[token, user], ...others] = readLocalUsers(undefined);
    expect(user).toBe('local-planner');
    expect(token).toMatch(/^[0-9a-f]{32}$/);
    expect(others).toEqual([]);
    expect([...readLocalUsers('').keys()][0]).not.toBe(token);
  });

  test.each(['asha', 'short:asha', 'first-token:', 'first-token:asha,', 'first-token:asha,first-token:bela', 'first token:asha'])('"%s" is refused, and the message does not repeat it', (value) => {
    expect(() => readLocalUsers(value)).toThrow(/^LOCAL_AUTH_USERS /);
    expect(() => readLocalUsers(value)).not.toThrow(value);
  });
});
