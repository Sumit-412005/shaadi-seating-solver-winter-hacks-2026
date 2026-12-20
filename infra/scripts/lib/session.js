/**
 * The check before any script of this project changes something in AWS.
 *
 * The root user of an account can do everything, and no policy can limit it. So the scripts refuse it and
 * expect the deployment identity of `infra/bootstrap/deployer.yaml`. The setup is in PROJECT_CONTEXT.md.
 * Account ID and names stay out of the output.
 */
import { GetCallerIdentityCommand, STSClient } from '@aws-sdk/client-sts';

/** The only region of this project. Scripts pass it to every client and ignore other settings. */
export const REGION = 'ap-south-1';
export const STACK_NAME = 'shaadi-seating-solver-dev';

/** A problem that the user can solve. Its message is shown without a stack trace. */
export class SetupError extends Error {}

const SETUP = 'See "AWS deployment identity" in PROJECT_CONTEXT.md.';

/** @param {string} arn  Of the caller. @returns {string} What kind of identity it is, for the output. */
export function describeIdentity(arn) {
  const [, , , , , resource = ''] = arn.split(':');
  if (resource === 'root') throw new SetupError(`The AWS session belongs to the root user. Use the deployment identity instead. ${SETUP}`);
  return resource.split('/')[0] === 'assumed-role' ? 'role' : 'IAM user';
}

/**
 * @param {{ client?: { send: (command: object) => Promise<{ Arn?: string }> }, env?: Record<string, string|undefined> }} [options]
 * @returns {Promise<{ region: string }>}
 */
export async function requireProjectSession({ client = new STSClient({ region: REGION }), env = process.env } = {}) {
  for (const name of ['AWS_REGION', 'AWS_DEFAULT_REGION']) {
    if (env[name] && env[name] !== REGION) throw new SetupError(`${name} is ${env[name]}, but this project is only in ${REGION}.`);
  }
  let identity;
  try {
    identity = await client.send(new GetCallerIdentityCommand({}));
  } catch (error) {
    throw new SetupError(`There is no valid AWS session (${error.name}). Sign in with "aws login". ${SETUP}`);
  }
  console.log(`AWS session: ${describeIdentity(identity.Arn ?? '')}, region ${REGION}`);
  return { region: REGION };
}

/** Runs the main function of a script. @param {() => Promise<number|void>} main  May return an exit code. */
export async function runScript(main) {
  try {
    process.exitCode = (await main()) ?? 0;
  } catch (error) {
    console.error(error instanceof SetupError ? error.message : error);
    process.exitCode = 1;
  }
}
