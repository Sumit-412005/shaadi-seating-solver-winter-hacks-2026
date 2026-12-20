/**
 * End-to-end test of the deployed development stack: `npm run smoke:aws`.
 *
 * Two temporary Cognito users go through the same checks as `npm run smoke:backend`, over the public API.
 * Then the script looks behind it: executions in Step Functions, stored items in DynamoDB (validated again
 * on this computer), and the durations that Lambda reports. At the end it deletes its users and events,
 * also after a failure. With `-- --keep`, the event with the sample wedding and its user stay for a look.
 * With `-- --rounds=10`, it repeats the 400-guest workflow ten times for the measurements, and then starts
 * four jobs at once.
 */
import { strict as assert } from 'node:assert';
import { CloudWatchLogsClient, paginateFilterLogEvents } from '@aws-sdk/client-cloudwatch-logs';
import { DescribeExecutionCommand, SFNClient, paginateGetExecutionHistory } from '@aws-sdk/client-sfn';
import { derivePlanIdFromJobId } from '@shaadi/domain';
import { createDocumentClient, createDynamoTable, createRepositories } from '@shaadi/persistence';
import { validatePlan } from '@shaadi/validator';
import { changeRsvps, checkSampleWedding, checkSeating, checkSmallEvent, createClient, createReport, runJob } from '../../packages/backend/scripts/smokeChecks.js';
import { summarizeHistory, summarizeJobs, summarizeLambdaReports, summarizeTimes, toTable } from './lib/measurements.js';
import { SetupError, requireProjectSession, runScript } from './lib/session.js';
import { readOutputs } from './lib/stacks.js';
import { createUserAdmin, newPassword, temporaryAddress } from './lib/users.js';

const keep = process.argv.includes('--keep');
const rounds = Number(process.argv.find((arg) => arg.startsWith('--rounds='))?.slice('--rounds='.length) ?? 0);
const LOG_DELAY_LIMIT_MS = 90_000;
const CLEANUP_LIMIT_MS = 60_000;
/** How many jobs `checkSmallEvent` runs to their end. */
const SMALL_EVENT_JOBS = 3;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await runScript(async () => {
  if (!Number.isInteger(rounds) || rounds < 0 || rounds > 40) throw new SetupError('--rounds needs a whole number from 0 to 40.');
  const { region } = await requireProjectSession();
  const outputs = await readOutputs();
  const cognito = createUserAdmin(outputs);
  const sfn = new SFNClient({ region });
  const logs = new CloudWatchLogsClient({ region });
  const repositories = createRepositories({ table: createDynamoTable({ documentClient: createDocumentClient({ region }), tableName: outputs.TableName }) });

  const report = createReport();
  const { step, part } = report;
  const startedAt = Date.now();
  const responses = [];
  const users = [];
  const target = { baseUrl: outputs.ApiUrl, tokens: {}, hasGateway: true, pollMs: 500, onResponse: (response) => responses.push(response) };

  async function signIn(name) {
    const username = temporaryAddress(`smoke-${name}`);
    const password = newPassword();
    await cognito.create(username);
    users.push(username);
    await cognito.setPassword(username, password);
    return cognito.signIn(username, password);
  }

  const executionArnOf = (jobId) => `${outputs.StateMachineArn.replace(':stateMachine:', ':execution:')}:${jobId}`;
  async function readHistory(executionArn) {
    const events = [];
    for await (const page of paginateGetExecutionHistory({ client: sfn }, { executionArn })) events.push(...page.events);
    return summarizeHistory(events);
  }
  /** Checks the executions of all jobs of an event and keeps their times. */
  async function readJobs(api, eventId) {
    const found = (await api.get(`/events/${eventId}/jobs`)).jobs;
    for (const job of found) {
      const executionArn = executionArnOf(job.id);
      const execution = await sfn.send(new DescribeExecutionCommand({ executionArn }));
      assert.equal(execution.status, 'SUCCEEDED');
      assert.deepEqual(JSON.parse(execution.input), { eventId, jobId: job.id });
      job.execution = await readHistory(executionArn);
      assert.ok(job.execution.largestPayloadBytes < 8 * 1024, `${job.execution.largestPayloadBytes} bytes between two states.`);
      const { plan } = await api.get(`/events/${eventId}/plans/${job.resultPlanId}`);
      Object.assign(job, { solverMs: plan.solverRun.computeMs, mode: plan.sourceMode, totalMs: Date.parse(job.timings.finishedAt) - Date.parse(job.timings.queuedAt) });
    }
    return found;
  }
  async function runSuccessfulJob(api, event, path, options) {
    const job = await runJob(api, event, path, options, target.pollMs);
    assert.equal(job.status, 'SUCCEEDED', JSON.stringify(job));
    return job;
  }

  let sampleEventId = null;
  const jobs = [];
  const together = [];
  let lambda = null;
  try {
    await part('Sign-in with Cognito', async () => {
      await step('create two temporary users and sign them in', async () => {
        target.tokens.planner = await signIn('planner');
        target.tokens.stranger = await signIn('stranger');
      });
      await step('without a token or with a changed one, API Gateway refuses every route but the health check', async () => {
        const api = createClient(target);
        assert.equal((await api.get('/health', { token: null })).status, 'ok');
        const [header, payload, signature] = target.tokens.planner.split('.');
        const changed = [header, payload, signature.split('').reverse().join('')].join('.');
        for (const token of [null, changed]) {
          await api.unauthenticated('GET', '/events', token);
          await api.unauthenticated('POST', '/events/evt_1/optimize', token);
        }
      });
      await step('browsers may call the API from the web app and from no other page', async () => {
        const preflight = (origin) =>
          fetch(`${outputs.ApiUrl}/events`, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' } });
        const answer = (origin) => fetch(`${outputs.ApiUrl}/health`, { headers: { origin } });
        assert.equal((await answer('http://localhost:5173')).headers.get('access-control-allow-origin'), 'http://localhost:5173');
        assert.equal((await answer('https://example.com')).headers.get('access-control-allow-origin'), null);
        const allowed = await preflight('http://localhost:5173');
        assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:5173');
        assert.match(allowed.headers.get('access-control-allow-methods'), /POST/);
        assert.equal((await preflight('https://example.com')).headers.get('access-control-allow-origin'), null);
      });
    });
    if (!target.tokens.stranger) return report.finish();

    await part('A small event', () => checkSmallEvent(target, report));

    await part('The sample wedding with 400 guests', async () => {
      const api = createClient(target);
      sampleEventId = await step('create the event and import the sample wedding', async () => {
        const { event } = await api.post('/events', { name: 'Smoke test: sample wedding', eventDate: '2026-12-20' }, 201);
        assert.equal((await api.post(`/events/${event.id}/import/sample`)).import.status, 'COMPLETED');
        return event.id;
      });
      await step('a FULL job seats the guests and activates the plan', async () => {
        await runSuccessfulJob(api, `/events/${sampleEventId}`, 'optimize', { activateOnSuccess: true });
      });
      await checkSampleWedding(target, report, sampleEventId);
    });

    await part('A job whose event disappears', async () => {
      const api = createClient(target);
      await step('the execution breaks off through MarkJobFailed, and nothing is left behind', async () => {
        const { event } = await api.post('/events', { name: 'Smoke test: deleted during a job', eventDate: '2026-12-20' }, 201);
        await api.post(`/events/${event.id}/import/sample`);
        const { job } = await api.post(`/events/${event.id}/optimize`, {}, 202);
        await api.call(202, 'DELETE', `/events/${event.id}`);
        const executionArn = executionArnOf(job.id);
        const end = Date.now() + CLEANUP_LIMIT_MS;
        let status;
        while ((status = (await sfn.send(new DescribeExecutionCommand({ executionArn }))).status) === 'RUNNING' || (await repositories.events.get(event.id))) {
          if (Date.now() > end) throw new Error('The execution or the cleanup did not end in time.');
          await wait(500);
        }
        assert.equal(status, 'FAILED');
        const { states } = await readHistory(executionArn);
        assert.equal(states.at(-1).name, 'MarkJobFailed');
        assert.ok(Number.isFinite(states.at(-1).ms), 'MarkJobFailed did not end.');
        assert.equal(await repositories.jobs.get(event.id, job.id), null);
        assert.deepEqual(await repositories.plans.getAssignments(derivePlanIdFromJobId(job.id)), []);
      });
    });

    if (rounds > 0) {
      await part(`${rounds} rounds of the 400-guest workflow`, async () => {
        const api = createClient(target);
        let event;
        for (let round = 1; round <= rounds; round++) {
          await step(`round ${round}: import, FULL job, late RSVPs, INCREMENTAL job`, async () => {
            const { event: created } = await api.post('/events', { name: `Smoke test: round ${round}`, eventDate: '2026-12-20' }, 201);
            event = `/events/${created.id}`;
            await api.post(`${event}/import/sample`);
            await runSuccessfulJob(api, event, 'optimize', { activateOnSuccess: true });
            const { guests } = await api.get(`${event}/guests`);
            checkSeating(await api.get(`${event}/plans/active`), guests.filter((g) => g.rsvpStatus === 'CONFIRMED').map((g) => g.id));
            await changeRsvps(api, event, guests);
            await runSuccessfulJob(api, event, 'reoptimize', { activateOnSuccess: true });
            const active = await api.get(`${event}/plans/active`);
            assert.deepEqual([active.plan.sourceMode, active.assignments.length, active.plan.validationSummary.violationCount], ['INCREMENTAL', 399, 0]);
            jobs.push(...(await readJobs(api, created.id)));
          });
        }
        await step('four FULL jobs at the same time', async () => {
          const ended = await Promise.all([1, 2, 3, 4].map((seed) => runSuccessfulJob(api, event, 'optimize', { seed })));
          const ids = new Set(ended.map((job) => job.id));
          together.push(...(await readJobs(api, event.split('/').at(-1))).filter((job) => ids.has(job.id)));
          assert.equal(together.length, 4);
        });
      });
    }

    await part('Behind the API', async () => {
      const api = createClient(target);
      await step('DynamoDB has the complete active plan, and it keeps HC-01 to HC-07', async () => {
        const snapshot = await repositories.events.loadSnapshot(sampleEventId);
        assert.deepEqual([snapshot.guests.length, snapshot.tables.length, snapshot.families.length, snapshot.relationships.length], [440, 48, 69, 141]);
        const assignments = await repositories.plans.getAssignments(snapshot.event.activePlanId);
        assert.equal(assignments.length, 399);
        assert.deepEqual(validatePlan({ snapshot, assignments, mode: 'FULL' }).violations, []);
        const plan = await repositories.plans.get(sampleEventId, snapshot.event.activePlanId);
        assert.ok(Number.isFinite(plan.scoreBreakdown.total));
      });
      await step('every job is one successful execution of the state machine, with small payloads', async () => {
        const found = await readJobs(api, sampleEventId);
        assert.equal(found.length, 3);
        jobs.push(...found);
      });
      await step('Lambda has reported the durations', async () => {
        const read = async (logGroupName) => {
          const messages = [];
          for await (const page of paginateFilterLogEvents({ client: logs }, { logGroupName, startTime: startedAt, filterPattern: '{ $.type = "platform.report" }' })) messages.push(...page.events);
          return messages;
        };
        const end = Date.now() + LOG_DELAY_LIMIT_MS;
        let messages;
        for (;;) {
          messages = (await Promise.all([outputs.ApiFunctionLogGroupName, outputs.WorkflowLogGroupName].map(read))).flat();
          // The last task of every job. The logs arrive a few seconds late.
          if (messages.filter((m) => /finalize-job/.test(m.logStreamName)).length >= jobs.length + together.length + SMALL_EVENT_JOBS && messages.some((m) => /-api/.test(m.logStreamName))) break;
          if (Date.now() > end) throw new Error('The logs did not arrive in time.');
          await wait(3000);
        }
        lambda = summarizeLambdaReports(messages);
      });
    });
  } finally {
    await part('Cleanup', async () => {
      const api = createClient(target);
      if (keep && sampleEventId) console.log(`  kept  event ${sampleEventId} and its user ${users[0]}`);
      // Also what a failed part has left behind. Only events of the temporary user are in this list.
      const left = target.tokens.planner ? (await api.get('/events')).events : [];
      for (const { id } of left.filter((event) => !(keep && event.id === sampleEventId))) {
        await step('delete an event with all its records', async () => {
          await api.call(202, 'DELETE', `/events/${id}`);
          const end = Date.now() + CLEANUP_LIMIT_MS;
          // The record of the event itself is deleted last.
          while (await repositories.events.get(id)) {
            if (Date.now() > end) throw new Error(`The event ${id} is still stored.`);
            await wait(1000);
          }
        });
      }
      for (const username of keep ? users.slice(1) : users) {
        await step('delete a temporary user', () => cognito.remove(username));
      }
    });
  }

  console.log(`\nMeasured in ${region}, seen from this computer (so every API time includes the way over the internet)`);
  console.log(toTable(['Request', 'count', 'median ms', 'p95 ms', 'max ms'], summarizeTimes(responses)));
  const header = ['count', 'request to stored result ms', 'execution ms', 'solver ms'];
  if (together.length > 0) console.log(`\n${toTable(['Four jobs at once, median / p95 / max', ...header], summarizeJobs(together))}`);
  if (jobs.length > 0) {
    console.log(`\n${toTable(['Job, median / p95 / max', ...header], summarizeJobs(jobs))}`);
    console.log(`State transitions per job: ${Math.max(...jobs.map((job) => job.execution.transitions))}, largest payload: ${Math.max(...jobs.map((job) => job.execution.largestPayloadBytes))} bytes`);
    console.log(`\n${toTable(['State', 'median ms'], Object.entries(Object.groupBy(jobs.flatMap((job) => job.execution.states), (state) => state.name)).map(([name, states]) => [name, states.map((s) => s.ms).sort((a, b) => a - b)[states.length >> 1]]))}`);
  }
  if (lambda) console.log(`\n${toTable(['Lambda function', 'calls', 'median ms', 'max ms', 'cold starts', 'max init ms', 'memory MB', 'max used MB'], lambda)}`);
  return report.finish();
});
