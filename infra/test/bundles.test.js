/** The files that are deployed: built as for AWS, then loaded and called as Lambda does. */
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { createHttpEvent } from '../../packages/backend/src/local/httpEvent.js';
import { buildBundles } from '../scripts/lib/bundle.js';
import { template } from './helpers/workflow.js';

let folder;
let bundles;
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'shaadi-bundles-'));
  bundles = await buildBundles(join(folder, 'dist'));
  // The functions read their settings when they are loaded.
  for (const [name, value] of Object.entries({ TABLE_NAME: 'none', STATE_MACHINE_ARN: 'none', CLEANUP_FUNCTION_NAME: 'none', LOG_LEVEL: 'silent', AWS_REGION: 'ap-south-1' })) vi.stubEnv(name, value);
}, 60_000);
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(folder, { recursive: true, force: true });
});

const fileOf = (name) => bundles.find((bundle) => bundle.name === name).file;
const load = (name) => import(/* @vite-ignore */ pathToFileURL(fileOf(name)).href);

test('every handler of the template exists', async () => {
  const functions = Object.values(template.Resources).filter(({ Type }) => Type === 'AWS::Serverless::Function');
  expect(functions).toHaveLength(7);
  for (const { Properties } of functions) {
    const [, bundle] = /^dist\/(\w+)\/$/.exec(Properties.CodeUri);
    const [file, handler] = Properties.Handler.split('.');
    expect(file).toBe('index');
    expect((await load(bundle))[handler], Properties.Handler).toBeTypeOf('function');
  }
});

test('the API answers from its bundle', async () => {
  const { handler } = await load('api');
  expect(await handler(createHttpEvent({ method: 'GET', url: '/api/v1/health' }))).toMatchObject({ statusCode: 200 });
  expect(await handler(createHttpEvent({ method: 'GET', url: '/api/v1/events' }))).toMatchObject({ statusCode: 401 });
});

test('errors keep their names, by which Step Functions decides about a retry', async () => {
  const { optimizeAndStagePlan } = await load('workflow');
  await expect(optimizeAndStagePlan({ eventId: 'x', jobId: 'y' })).rejects.toMatchObject({ name: 'InternalInvariantError' });
  expect(readFileSync(fileOf('workflow'), 'utf8')).toMatch(/\.name="PartialWriteError"/);
});
