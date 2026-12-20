/**
 * Runs the repository contract against DynamoDB in AWS: `npm run test:dynamodb-aws`.
 *
 * It creates a table with a random name, waits until it can be used, runs the tests and deletes this table
 * again, also if the tests fail or Ctrl+C ends them. It never touches the table of the application.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient, waitUntilTableExists, waitUntilTableNotExists } from '@aws-sdk/client-dynamodb';
import { TABLE_DEFINITION } from '../../packages/persistence/test/helpers/tableDefinition.js';
import { REGION, requireProjectSession, runScript } from './lib/session.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

await runScript(async () => {
  const { region } = await requireProjectSession();
  const client = new DynamoDBClient({ region });
  const TableName = `shaadi-contract-test-${randomBytes(6).toString('hex')}`;
  // Ctrl+C reaches the test process too. This process has to live on until the table is deleted.
  let interrupted = false;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(signal, () => (interrupted = true));

  const start = performance.now();
  const seconds = () => ((performance.now() - start) / 1000).toFixed(1);
  console.log(`Creating the temporary table ${TableName}`);
  try {
    await client.send(
      new CreateTableCommand({
        ...TABLE_DEFINITION,
        TableName,
        Tags: Object.entries({ Project: 'ShaadiSeatingSolver', Environment: 'development', ManagedBy: 'test:dynamodb-aws' }).map(([Key, Value]) => ({ Key, Value })),
      }),
    );
    await waitUntilTableExists({ client, maxWaitTime: 120, minDelay: 1, maxDelay: 3 }, { TableName });
    console.log(`The table is active after ${seconds()} s.`);
    if (interrupted) return 1;
    const tests = spawn(process.execPath, [`${ROOT}node_modules/vitest/vitest.mjs`, 'run', '--project', 'dynamodb-aws'], {
      cwd: ROOT,
      stdio: 'inherit',
      env: { ...process.env, DYNAMODB_AWS_TEST_TABLE: TableName, DYNAMODB_AWS_TEST_REGION: region },
    });
    return await new Promise((resolve, reject) => tests.once('error', reject).once('exit', (code) => resolve(code ?? 1)));
  } finally {
    await deleteTable(client, TableName);
    console.log(`The temporary table is deleted. Total time ${seconds()} s.`);
  }
});

/** A table that is still being created cannot be deleted yet, so this waits if necessary. */
async function deleteTable(client, TableName) {
  try {
    await waitUntilTableExists({ client, maxWaitTime: 120, minDelay: 1, maxDelay: 3 }, { TableName }).catch(() => {});
    await client.send(new DeleteTableCommand({ TableName }));
    await waitUntilTableNotExists({ client, maxWaitTime: 120, minDelay: 1, maxDelay: 5 }, { TableName });
  } catch (error) {
    if (error.name === 'ResourceNotFoundException') return;
    console.error(`The temporary table could not be deleted. Delete it with:\n  aws dynamodb delete-table --region ${REGION} --table-name ${TableName}`);
    throw error;
  }
}
