/**
 * Smoke test of the backend API: `npm run smoke:backend`.
 *
 * It starts the development server as `npm run dev:backend` does, on a free port, and works through the
 * API over real HTTP: first without data, then with the 400-guest sample wedding. It needs no setup, stops
 * its servers at the end, and exits with 1 if anything is not as expected. The data is in memory, so this
 * says nothing about DynamoDB or AWS; `npm run smoke:aws` does the same with the deployed backend.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { checkSampleWedding, checkSmallEvent, createReport } from './smokeChecks.js';

const SERVER = fileURLToPath(new URL('dev-server.js', import.meta.url));
const STARTUP_TIMEOUT_MS = 30_000;

/** Start the server and wait until it says where it listens. */
async function startServer(args) {
  const tokens = { planner: randomBytes(16).toString('hex'), stranger: randomBytes(16).toString('hex') };
  const child = spawn(process.execPath, [SERVER, ...args], {
    env: { ...process.env, PORT: '0', LOG_LEVEL: 'error', LOCAL_AUTH_USERS: `${tokens.planner}:planner,${tokens.stranger}:stranger` },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  let errors = '';
  child.stderr.on('data', (chunk) => (errors += chunk));
  const output = { baseUrl: null, sampleEventId: null, log: [] };
  const ready = new Promise((resolve) => {
    createInterface({ input: child.stdout }).on('line', (line) => {
      output.log.push(line);
      output.baseUrl ??= /^Backend: +(\S+)/.exec(line)?.[1] ?? null;
      output.sampleEventId ??= /^Sample: +\/events\/(\S+)/.exec(line)?.[1] ?? null;
      if (output.baseUrl && (output.sampleEventId || !args.includes('--sample'))) resolve();
    });
  });
  let timer;
  const problem = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`The server did not start within ${STARTUP_TIMEOUT_MS / 1000} s.`)), STARTUP_TIMEOUT_MS);
    exited.then((code) => reject(new Error(`The server ended with code ${code}. ${errors}`)));
  });
  const stop = async () => {
    child.kill();
    await exited;
  };
  try {
    await Promise.race([ready, problem]);
  } catch (error) {
    await stop();
    throw error;
  } finally {
    clearTimeout(timer);
    problem.catch(() => {});
  }
  return { ...output, tokens, stop };
}

const report = createReport();
for (const [title, args, check] of [
  ['Server without sample data', [], checkSmallEvent],
  ['Server with the sample wedding (--sample)', ['--sample'], checkSampleWedding],
]) {
  await report.part(title, async () => {
    const server = await report.step('the server starts', () => startServer(args));
    try {
      await check(server, report, server.sampleEventId);
    } finally {
      await server.stop();
    }
  });
}
process.exitCode = report.finish();
