import { InvokeCommand } from '@aws-sdk/client-lambda';
import { StartExecutionCommand } from '@aws-sdk/client-sfn';

/**
 * Starts the state machine that works on a stored job (`ARCHITECTURE.md` §11.3). The execution has the name
 * of the job, so Step Functions refuses to run a job twice, and a repeated request of the SDK is harmless.
 *
 * @param {{ client: import('@aws-sdk/client-sfn').SFNClient, stateMachineArn: string }} options
 * @returns {import('../ports.js').WorkflowStarter}
 */
export const createStepFunctionsStarter = ({ client, stateMachineArn }) => ({
  async start({ eventId, jobId }) {
    await client.send(new StartExecutionCommand({ stateMachineArn, name: jobId, input: JSON.stringify({ eventId, jobId }) }));
  },
});

/**
 * Requests the deletion of an event from the cleanup function. `Event` means that Lambda accepts the request
 * and answers at once; it also repeats a failed run.
 *
 * @param {{ client: import('@aws-sdk/client-lambda').LambdaClient, functionName: string }} options
 * @returns {import('../ports.js').CleanupRequester}
 */
export const createLambdaCleanupRequester = ({ client, functionName }) => ({
  async request(eventId) {
    await client.send(new InvokeCommand({ FunctionName: functionName, InvocationType: 'Event', Payload: JSON.stringify({ eventId }) }));
  },
});
