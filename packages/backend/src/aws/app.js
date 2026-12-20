import { LambdaClient } from '@aws-sdk/client-lambda';
import { SFNClient } from '@aws-sdk/client-sfn';
import { createDocumentClient, createDynamoTable, createRepositories } from '@shaadi/persistence';
import { createApi, createEventCleanup, createWorkflowTasks } from '../app.js';
import { createLogger } from '../utils/logger.js';
import { createLambdaCleanupRequester, createStepFunctionsStarter } from './ports.js';

/**
 * The backend on AWS services. Each Lambda function creates the one part that it needs, when its module is
 * loaded: clients and connections are then reused by all invocations of the same environment, and a missing
 * setting shows at the start and not in some later request. Region and credentials come from the function's
 * environment and its execution role.
 *
 * The settings are environment variables that `infra/template.yaml` sets.
 *
 * @typedef {Record<string, string|undefined>} Environment
 */

/** @param {Environment} env @param {string} name */
function setting(env, name) {
  if (!env[name]) throw new Error(`The environment variable ${name} is not set.`);
  return env[name];
}

/** @param {Environment} env @param {object} documentClient */
const commonOptions = (env, documentClient) => ({
  repositories: createRepositories({ table: createDynamoTable({ documentClient, tableName: setting(env, 'TABLE_NAME') }) }),
  logger: createLogger({ level: env.LOG_LEVEL }),
});

/**
 * @param {Environment} env
 * @param {{ documentClient?: object, sfnClient?: object, lambdaClient?: object }} [clients]  Replacements for tests.
 */
export const createAwsApi = (env, { documentClient = createDocumentClient(), sfnClient = new SFNClient(), lambdaClient = new LambdaClient() } = {}) =>
  createApi({
    ...commonOptions(env, documentClient),
    workflow: createStepFunctionsStarter({ client: sfnClient, stateMachineArn: setting(env, 'STATE_MACHINE_ARN') }),
    cleanup: createLambdaCleanupRequester({ client: lambdaClient, functionName: setting(env, 'CLEANUP_FUNCTION_NAME') }),
  });

/** @param {Environment} env @param {{ documentClient?: object }} [clients] */
export const createAwsWorkflowTasks = (env, { documentClient = createDocumentClient() } = {}) => createWorkflowTasks(commonOptions(env, documentClient));

/** @param {Environment} env @param {{ documentClient?: object }} [clients] */
export const createAwsEventCleanup = (env, { documentClient = createDocumentClient() } = {}) => createEventCleanup(commonOptions(env, documentClient));
