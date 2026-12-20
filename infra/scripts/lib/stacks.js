/** What the scripts read from the deployed stacks. */
import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import { REGION, STACK_NAME, SetupError } from './session.js';

/** The stack of `infra/bootstrap/deployer.yaml`. Only the account owner can change it. */
export const IDENTITY_STACK_NAME = 'shaadi-seating-dev-identity';

const newClient = () => new CloudFormationClient({ region: REGION });

/** @returns {Promise<Record<string, string>>} */
async function outputsOf(client, StackName) {
  const { Stacks } = await client.send(new DescribeStacksCommand({ StackName }));
  return Object.fromEntries((Stacks[0].Outputs ?? []).map(({ OutputKey, OutputValue }) => [OutputKey, OutputValue]));
}

/** @returns {Promise<Record<string, string>>} The outputs of `infra/template.yaml`. */
export const readOutputs = (client = newClient()) =>
  outputsOf(client, STACK_NAME).catch((error) => {
    if (error.name === 'ValidationError') throw new SetupError(`The stack ${STACK_NAME} does not exist in ${REGION}. Deploy it with "npm run aws:deploy".`);
    throw error;
  });

/** @returns {Promise<{ appId: string, branchName: string, url: string }>} Where the web app is hosted. */
export async function readWebApp(client = newClient()) {
  const missing = `The hosting of the web app does not exist yet. The account owner has to update the stack ${IDENTITY_STACK_NAME} first. See "AWS deployment identity" in PROJECT_CONTEXT.md.`;
  const { WebAppId: appId, WebAppUrl: url } = await outputsOf(client, IDENTITY_STACK_NAME).catch((error) => {
    // Before that update, this identity may not even read the stack.
    if (['AccessDenied', 'AccessDeniedException', 'ValidationError'].includes(error.name)) throw new SetupError(missing);
    throw error;
  });
  if (!appId || !url) throw new SetupError(missing);
  return { appId, branchName: 'main', url };
}

/** The settings of the web app. All of them are public. @param {Record<string, string>} outputs  Of the application stack. */
export const webSettings = ({ ApiUrl, UserPoolId, UserPoolClientId }) => ({
  VITE_API_URL: ApiUrl,
  VITE_AWS_REGION: REGION,
  VITE_USER_POOL_ID: UserPoolId,
  VITE_USER_POOL_CLIENT_ID: UserPoolClientId,
});
