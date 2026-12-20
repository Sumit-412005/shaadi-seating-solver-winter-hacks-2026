/** The parts of the AWS scripts that can be tested without AWS. */
import { describe, expect, test, vi } from 'vitest';
import { summarizeHistory, summarizeJobs, summarizeLambdaReports, summarizeTimes, toTable } from '../scripts/lib/measurements.js';
import { SetupError, requireProjectSession } from '../scripts/lib/session.js';
import { readOutputs, readWebApp, webSettings } from '../scripts/lib/stacks.js';
import { createUserAdmin, newPassword, temporaryAddress } from '../scripts/lib/users.js';

describe('the check before a script changes something in AWS', () => {
  const account = '123456789012';
  const clientOf = (Arn) => ({ send: vi.fn(async () => ({ Arn })) });

  test('refuses the root user', async () => {
    const error = await requireProjectSession({ client: clientOf(`arn:aws:iam::${account}:root`), env: {} }).catch((e) => e);
    expect(error).toBeInstanceOf(SetupError);
    expect(error.message).toMatch(/root user/);
  });

  test.each(['AWS_REGION', 'AWS_DEFAULT_REGION'])('refuses another region in %s before it asks AWS anything', async (name) => {
    const client = clientOf(`arn:aws:iam::${account}:user/deployer`);
    await expect(requireProjectSession({ client, env: { [name]: 'us-east-1' } })).rejects.toThrow(/only in ap-south-1/);
    expect(client.send).not.toHaveBeenCalled();
  });

  test('explains a missing session', async () => {
    const client = { send: () => Promise.reject(Object.assign(new Error('x'), { name: 'CredentialsProviderError' })) };
    await expect(requireProjectSession({ client, env: {} })).rejects.toThrow(/aws login/);
  });

  test.each([
    [`arn:aws:iam::${account}:user/someone`, 'IAM user'],
    [`arn:aws:sts::${account}:assumed-role/deployer/someone`, 'role'],
  ])('accepts %s without printing who it is', async (arn, kind) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(await requireProjectSession({ client: clientOf(arn), env: { AWS_REGION: 'ap-south-1' } })).toEqual({ region: 'ap-south-1' });
      expect(log.mock.calls).toEqual([[`AWS session: ${kind}, region ap-south-1`]]);
    } finally {
      log.mockRestore();
    }
  });
});

describe('the stacks', () => {
  const clientOf = (Outputs) => ({ send: vi.fn(async () => ({ Stacks: [{ Outputs }] })) });
  const refusing = (name) => ({ send: () => Promise.reject(Object.assign(new Error('internal text'), { name })) });

  test('the web app gets public settings only', async () => {
    const outputs = await readOutputs(clientOf(Object.entries({ ApiUrl: 'https://api', UserPoolId: 'pool', UserPoolClientId: 'client', TableName: 'table', StateMachineArn: 'arn' }).map(([OutputKey, OutputValue]) => ({ OutputKey, OutputValue }))));
    expect(webSettings(outputs)).toEqual({ VITE_API_URL: 'https://api', VITE_AWS_REGION: 'ap-south-1', VITE_USER_POOL_ID: 'pool', VITE_USER_POOL_CLIENT_ID: 'client' });
  });

  test('a stack that does not exist is explained', async () => {
    await expect(readOutputs(refusing('ValidationError'))).rejects.toThrow(/npm run aws:deploy/);
  });

  test('the hosting is read from the identity stack', async () => {
    const client = clientOf([{ OutputKey: 'WebAppId', OutputValue: 'd1' }, { OutputKey: 'WebAppUrl', OutputValue: 'https://main.d1.amplifyapp.com' }]);
    expect(await readWebApp(client)).toEqual({ appId: 'd1', branchName: 'main', url: 'https://main.d1.amplifyapp.com' });
    expect(client.send.mock.calls[0][0].input).toEqual({ StackName: 'shaadi-seating-dev-identity' });
  });

  test.each([['no permission yet', refusing('AccessDenied')], ['an old version of the stack', clientOf([{ OutputKey: 'DeployerName', OutputValue: 'x' }])]])('missing hosting (%s) names the person who can create it', async (_, client) => {
    const error = await readWebApp(client).catch((e) => e);
    expect(error).toBeInstanceOf(SetupError);
    expect(error.message).toMatch(/account owner has to update the stack shaadi-seating-dev-identity/);
  });

  test('another problem is not hidden', async () => {
    await expect(readWebApp(refusing('ThrottlingException'))).rejects.toThrow('internal text');
  });
});

describe('users for the scripts', () => {
  test('a password follows the policy of the pool and is never the same', () => {
    const passwords = Array.from({ length: 50 }, newPassword);
    for (const password of passwords) expect(password).toMatch(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{12,}$/);
    expect(new Set(passwords).size).toBe(50);
    expect(temporaryAddress('e2e')).toMatch(/^e2e-[0-9a-f]{8}@example\.com$/);
  });

  test('a user is created without a message, and an existing one is left alone', async () => {
    const client = { send: vi.fn(async () => ({})) };
    const users = createUserAdmin({ UserPoolId: 'pool', UserPoolClientId: 'client' }, client);
    expect(await users.create('a@example.com')).toBe(true);
    expect(client.send.mock.calls[0][0].input).toMatchObject({ UserPoolId: 'pool', Username: 'a@example.com', MessageAction: 'SUPPRESS' });
    client.send.mockRejectedValueOnce(Object.assign(new Error(), { name: 'UsernameExistsException' }));
    expect(await users.create('a@example.com')).toBe(false);
    client.send.mockRejectedValueOnce(Object.assign(new Error(), { name: 'AccessDeniedException' }));
    await expect(users.create('a@example.com')).rejects.toHaveProperty('name', 'AccessDeniedException');
  });
});

describe('measurements', () => {
  test('requests are grouped by route, without refused ones', () => {
    const request = (path, ms, status = 200) => ({ method: 'GET', path, ms, status });
    const requests = [request('/events/evt_1/plans/pln_1', 30), request('/events/evt_2/plans/pln_2?limit=1', 10), request('/events/evt_2/plans/active', 5), request('/events', 99, 401)];
    expect(summarizeTimes(requests)).toEqual([
      ['GET /events/{id}/plans/active', 1, 5, 5, 5],
      ['GET /events/{id}/plans/{id}', 2, 10, 30, 30],
    ]);
  });

  test('an execution has a duration, state transitions, task times and a largest payload', () => {
    const at = (ms) => new Date(1_000_000 + ms);
    const entered = (name, ms, input, type = 'TaskStateEntered') => ({ type, timestamp: at(ms), stateEnteredEventDetails: { name, input } });
    const exited = (name, ms, output) => ({ type: 'TaskStateExited', timestamp: at(ms), stateExitedEventDetails: { name, output } });
    const history = [
      { type: 'ExecutionStarted', timestamp: at(0) },
      entered('A', 10, '{}'),
      { type: 'TaskSucceeded', timestamp: at(100) },
      exited('A', 110, '{"a":"ä"}'),
      entered('B', 110, '{"a":"ä"}', 'ChoiceStateEntered'),
      entered('C', 120, '{}'),
      exited('C', 150, '{}'),
      { type: 'ExecutionSucceeded', timestamp: at(160) },
    ];
    expect(summarizeHistory(history)).toEqual({ totalMs: 160, transitions: 3, largestPayloadBytes: 10, states: [{ name: 'A', ms: 100 }, { name: 'C', ms: 30 }] });
  });

  test('jobs are grouped by mode, with median, 95th percentile and maximum of their times', () => {
    const job = (mode, ms) => ({ mode, totalMs: ms + 100, execution: { totalMs: ms }, solverMs: ms / 10 });
    expect(summarizeJobs([job('INCREMENTAL', 50), job('FULL', 300), job('FULL', 100), job('FULL', 200)])).toEqual([
      ['FULL', 3, '300 / 400 / 400', '200 / 300 / 300', '20 / 30 / 30'],
      ['INCREMENTAL', 1, '150 / 150 / 150', '50 / 50 / 50', '5 / 5 / 5'],
    ]);
  });

  test('Lambda reports are grouped by function, with cold starts', () => {
    const report = (stream, metrics) => ({
      logStreamName: `2026/12/19/${stream}[$LATEST]0123`,
      message: JSON.stringify({ type: 'platform.report', record: { metrics: { memorySizeMB: 512, maxMemoryUsedMB: 100, ...metrics } } }),
    });
    const reports = [
      report('shaadi-seating-dev-api', { durationMs: 20.4, initDurationMs: 400.2 }),
      report('shaadi-seating-dev-api', { durationMs: 10, maxMemoryUsedMB: 120 }),
      report('shaadi-seating-dev-finalize-job', { durationMs: 5 }),
    ];
    expect(summarizeLambdaReports(reports)).toEqual([
      ['shaadi-seating-dev-api', 2, 10, 20, 1, 400, 512, 120],
      ['shaadi-seating-dev-finalize-job', 1, 5, 5, 0, '', 512, 100],
    ]);
    expect(toTable(['Name', 'calls'], [['api', 2]])).toBe('Name  calls\napi       2');
  });
});
