/** What `src/aws` adds to the application: two ports and the settings. `infra/test` runs all of it together. */
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { SFNClient, StartExecutionCommand } from '@aws-sdk/client-sfn';
import { mockClient } from 'aws-sdk-client-mock';
import { describe, expect, test } from 'vitest';
import { createAwsApi, createAwsEventCleanup, createAwsWorkflowTasks } from '../../src/aws/app.js';
import { createLambdaCleanupRequester, createStepFunctionsStarter } from '../../src/aws/ports.js';

const region = 'ap-south-1';

describe('the ports on AWS services', () => {
  test('a job starts one execution with its own name, and only IDs as input', async () => {
    const client = new SFNClient({ region });
    const mock = mockClient(client);
    mock.on(StartExecutionCommand).resolves({ executionArn: 'arn' });
    await createStepFunctionsStarter({ client, stateMachineArn: 'machine' }).start({ eventId: 'evt_1', jobId: 'job_1', ownerId: 'planner' });
    expect(mock.commandCalls(StartExecutionCommand).map((c) => c.args[0].input)).toEqual([{ stateMachineArn: 'machine', name: 'job_1', input: '{"eventId":"evt_1","jobId":"job_1"}' }]);
  });

  test('a deletion is requested without waiting for it', async () => {
    const client = new LambdaClient({ region });
    const mock = mockClient(client);
    mock.on(InvokeCommand).resolves({ StatusCode: 202 });
    await createLambdaCleanupRequester({ client, functionName: 'cleanup' }).request('evt_1');
    expect(mock.commandCalls(InvokeCommand).map((c) => c.args[0].input)).toEqual([{ FunctionName: 'cleanup', InvocationType: 'Event', Payload: '{"eventId":"evt_1"}' }]);
  });

  test('if a service refuses, the caller gets the error and can fail the job', async () => {
    const refusal = Object.assign(new Error('No'), { name: 'AccessDeniedException' });
    const sfn = new SFNClient({ region });
    const lambda = new LambdaClient({ region });
    mockClient(sfn).on(StartExecutionCommand).rejects(refusal);
    mockClient(lambda).on(InvokeCommand).rejects(refusal);
    await expect(createStepFunctionsStarter({ client: sfn, stateMachineArn: 'm' }).start({ eventId: 'e', jobId: 'j' })).rejects.toBe(refusal);
    await expect(createLambdaCleanupRequester({ client: lambda, functionName: 'c' }).request('e')).rejects.toBe(refusal);
  });
});

describe('the settings of the functions', () => {
  const clients = { documentClient: {}, sfnClient: {}, lambdaClient: {} };
  const ENV = { TABLE_NAME: 't', STATE_MACHINE_ARN: 'm', CLEANUP_FUNCTION_NAME: 'c' };

  test.each([
    ['API', createAwsApi, ['TABLE_NAME', 'STATE_MACHINE_ARN', 'CLEANUP_FUNCTION_NAME']],
    ['workflow', createAwsWorkflowTasks, ['TABLE_NAME']],
    ['cleanup', createAwsEventCleanup, ['TABLE_NAME']],
  ])('the %s cannot start without its settings', (_, create, names) => {
    expect(() => create(ENV, clients)).not.toThrow();
    for (const name of names) expect(() => create({ ...ENV, [name]: '' }, clients)).toThrow(`The environment variable ${name} is not set.`);
  });

  test('the workflow has the five tasks of the architecture', () => {
    expect(Object.keys(createAwsWorkflowTasks(ENV, clients)).sort()).toEqual(['finalizeJob', 'loadAndCheckFeasibility', 'markJobFailed', 'optimizeAndStagePlan', 'verifyStagedPlan']);
  });
});
