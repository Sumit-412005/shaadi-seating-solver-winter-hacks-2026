/**
 * The application as it is wired for AWS: the real SDK clients, the DynamoDB adapter, the code of the Lambda
 * functions and the definition of the state machine. Only the services behind them are replaced: DynamoDB by
 * the fake endpoint of the persistence tests, Step Functions by the interpreter in `helpers`, Lambda by a call.
 * Every function has only the DynamoDB permissions of its role in the template.
 */
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { SFNClient, StartExecutionCommand } from '@aws-sdk/client-sfn';
import { mockClient } from 'aws-sdk-client-mock';
import { describe, expect, test } from 'vitest';
import { createAwsApi, createAwsEventCleanup, createAwsWorkflowTasks } from '../../packages/backend/src/aws/app.js';
import { createLocalClient } from '../../packages/backend/src/local/httpEvent.js';
import { createFakeDynamoDb } from '../../packages/persistence/test/helpers/fakeDynamoDb.js';
import { render } from '../scripts/lib/template.js';
import { clientOfRole } from './helpers/iam.js';
import { functionByArn, runWorkflow, template } from './helpers/workflow.js';

const region = 'ap-south-1';
const ENV = { TABLE_NAME: render({ Ref: 'DataTable' }, template), LOG_LEVEL: 'silent', STATE_MACHINE_ARN: 'machine', CLEANUP_FUNCTION_NAME: 'cleanup' };
/** Everything that may go through Step Functions: IDs, counts and codes. */
const PAYLOAD_FIELDS = ['eventId', 'jobId', 'check', 'inputDataVersion', 'solve', 'planId', 'assignmentCount', 'verify', 'status'];

const roleOf = (properties) => properties.Role['Fn::GetAtt'][0];

/** @param {{ replace?: Record<string, Function> }} [options]  Workflow tasks to run instead of the real ones. */
function createApplication({ replace = {} } = {}) {
  const { documentClient, size } = createFakeDynamoDb({ tableName: ENV.TABLE_NAME });
  const used = {};
  const clientOf = (properties) => {
    const role = roleOf(properties);
    used[role] ??= new Set();
    return clientOfRole(documentClient, role, (action) => used[role].add(action));
  };
  const tasks = Object.fromEntries(
    Object.values(functionByArn).map((properties) => {
      const name = properties.Handler.split('.')[1];
      return [name, replace[name] ?? createAwsWorkflowTasks(ENV, { documentClient: clientOf(properties) })[name]];
    }),
  );
  const cleanup = createAwsEventCleanup(ENV, { documentClient: clientOf(template.Resources.CleanupEventFunction.Properties) });

  const executions = new Map();
  const sfnClient = new SFNClient({ region });
  mockClient(sfnClient)
    .on(StartExecutionCommand, { stateMachineArn: ENV.STATE_MACHINE_ARN })
    .callsFake(({ name, input }) => {
      executions.set(name, runWorkflow(tasks, JSON.parse(input)));
      return {};
    });
  const deletions = [];
  const lambdaClient = new LambdaClient({ region });
  mockClient(lambdaClient)
    .on(InvokeCommand, { FunctionName: ENV.CLEANUP_FUNCTION_NAME, InvocationType: 'Event' })
    .callsFake(({ Payload }) => {
      deletions.push(cleanup(JSON.parse(Payload)));
      return { StatusCode: 202 };
    });

  const api = createAwsApi(ENV, { documentClient: clientOf(template.Resources.ApiFunction.Properties), sfnClient, lambdaClient });
  const planner = createLocalClient(api, { sub: 'planner' });
  /** Call the API and insist on the status. */
  const call = async (status, method, url, body) => {
    const response = await planner(method, url, body);
    expect(response.status, JSON.stringify(response.body)).toBe(status);
    return response.body;
  };
  /** Start a job and wait for the end of its execution. */
  const runJob = async (event, kind, options = {}) => {
    const started = (await call(202, 'POST', `${event}/${kind}`, options)).job;
    const execution = await executions.get(started.id);
    return { execution, job: (await call(200, 'GET', `${event}/jobs/${started.id}`)).job };
  };
  return { api, call, runJob, deletions, size, used };
}

describe('the application on AWS services', () => {
  test('the 400-guest wedding, from the import to an incremental plan and the deletion', async () => {
    const { call, runJob, deletions, size } = createApplication();
    const event = `/events/${(await call(201, 'POST', '/events', { name: 'Sample', eventDate: '2026-12-20' })).event.id}`;
    await call(200, 'POST', `${event}/import/sample`);

    const full = await runJob(event, 'optimize', { activateOnSuccess: true });
    expect(full.job.status).toBe('SUCCEEDED');
    expect(full.execution).toMatchObject({ status: 'SUCCEEDED', delays: [], visited: ['LoadAndCheckFeasibility', 'IsFeasible', 'OptimizeAndStagePlan', 'IsPlanStaged', 'VerifyStagedPlan', 'FinalizeJob'] });
    const first = await call(200, 'GET', `${event}/plans/active`);
    expect(first.assignments).toHaveLength(400);
    expect(first.plan.validationSummary).toMatchObject({ isValid: true, violationCount: 0 });

    const { guests } = await call(200, 'GET', `${event}/guests`);
    const declined = guests.filter((g) => g.rsvpStatus === 'CONFIRMED').slice(0, 3);
    await call(200, 'POST', `${event}/guests/rsvp`, { updates: declined.map(({ id, version }) => ({ guestId: id, rsvpStatus: 'DECLINED', version })) });
    const incremental = await runJob(event, 'reoptimize', { activateOnSuccess: true });
    expect(incremental.job.status).toBe('SUCCEEDED');
    const second = await call(200, 'GET', `${event}/plans/active`);
    expect([second.plan.sourceMode, second.assignments.length]).toEqual(['INCREMENTAL', 397]);
    expect((await call(200, 'GET', `${event}/plans/${second.plan.id}/diff`)).summary).toMatchObject({ added: 0, removed: 3 });

    // Far below the 256 KiB of Step Functions, and nothing personal.
    for (const payload of [...full.execution.payloads, ...incremental.execution.payloads]) {
      expect(Buffer.byteLength(JSON.stringify(payload))).toBeLessThan(1024);
      expect(PAYLOAD_FIELDS).toEqual(expect.arrayContaining(Object.keys(payload)));
    }

    await call(202, 'DELETE', event);
    await Promise.all(deletions);
    expect(size()).toBe(0);
  });

  test('a wedding with too few seats ends as INFEASIBLE, without a search', async () => {
    const { call, runJob } = createApplication();
    const event = `/events/${(await call(201, 'POST', '/events', { name: 'Small', eventDate: '2026-12-20' })).event.id}`;
    await call(201, 'POST', `${event}/tables`, { label: 'Table', capacity: 1 });
    for (const firstName of ['Asha', 'Bela']) await call(201, 'POST', `${event}/guests`, { firstName });
    const { job, execution } = await runJob(event, 'optimize');
    expect(job).toMatchObject({ status: 'INFEASIBLE', resultPlanId: null });
    expect(execution).toMatchObject({ status: 'SUCCEEDED', visited: ['LoadAndCheckFeasibility', 'IsFeasible', 'FinalizeJob'] });
  });

  test('a workflow that breaks off is ended by MarkJobFailed, which may delete the seats of its plan', async () => {
    const verifyStagedPlan = () => Promise.reject(new Error('broken'));
    const { call, runJob, used } = createApplication({ replace: { verifyStagedPlan } });
    const event = `/events/${(await call(201, 'POST', '/events', { name: 'Small', eventDate: '2026-12-20' })).event.id}`;
    await call(201, 'POST', `${event}/tables`, { label: 'Table', capacity: 2 });
    await call(201, 'POST', `${event}/guests`, { firstName: 'Asha' });
    const { job, execution } = await runJob(event, 'optimize');
    expect(execution.visited).toContain('MarkJobFailed');
    expect(job).toMatchObject({ status: 'FAILED', errorCode: 'WORKFLOW_TASK_FAILED' });
    expect([...used.PlanWriterRole]).toContain('dynamodb:BatchWriteItem');
  });

  test('a request without the claims of the authorizer is refused, except for the health check', async () => {
    const anonymous = createLocalClient(createApplication().api);
    expect((await anonymous('GET', '/health')).status).toBe(200);
    expect(await anonymous('GET', '/events')).toMatchObject({ status: 401, body: { error: { code: 'UNAUTHENTICATED' } } });
  });
});
