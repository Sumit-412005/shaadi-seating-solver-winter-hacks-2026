/**
 * Builds the web app for the deployed backend and puts it on Amplify Hosting: `npm run web:deploy`.
 *
 * The files go from this computer straight to Amplify. There is no Git connection, no build in AWS and no
 * role. The app and its branch belong to `infra/bootstrap/deployer.yaml`. `npm run web:build` only builds.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { globSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AmplifyClient, CreateDeploymentCommand, GetJobCommand, StartDeploymentCommand } from '@aws-sdk/client-amplify';
import { SetupError, requireProjectSession, runScript } from './lib/session.js';
import { readOutputs, readWebApp, webSettings } from './lib/stacks.js';

const WEB = fileURLToPath(new URL('../../apps/web/', import.meta.url));
const VITE = fileURLToPath(new URL('../../node_modules/vite/bin/vite.js', import.meta.url));
const DIST = `${WEB}dist/`;
const DEPLOY_LIMIT_MS = 5 * 60_000;
const POLL_MS = 2000;
const buildOnly = process.argv.includes('--build-only');

function build(settings) {
  // These values win over every .env file. The token for the local backend must not get into the build.
  const { status } = spawnSync(process.execPath, [VITE, 'build'], { cwd: WEB, stdio: 'inherit', env: { ...process.env, ...settings, VITE_LOCAL_TOKEN: '' } });
  if (status !== 0) throw new SetupError('The build failed.');
  return new Map(
    globSync('**/*', { cwd: DIST })
      .filter((file) => statSync(`${DIST}${file}`).isFile())
      .map((file) => [file.replaceAll('\\', '/'), readFileSync(`${DIST}${file}`)]),
  );
}

async function upload(amplify, { appId, branchName }, files) {
  const fileMap = Object.fromEntries([...files].map(([name, content]) => [name, createHash('md5').update(content).digest('hex')]));
  const { jobId, fileUploadUrls } = await amplify.send(new CreateDeploymentCommand({ appId, branchName, fileMap }));
  await Promise.all(
    [...files].map(async ([name, body]) => {
      const response = await fetch(fileUploadUrls[name], { method: 'PUT', body });
      if (!response.ok) throw new Error(`The upload of ${name} was refused (${response.status}).`);
    }),
  );
  await amplify.send(new StartDeploymentCommand({ appId, branchName, jobId }));
  for (const end = Date.now() + DEPLOY_LIMIT_MS; Date.now() < end; ) {
    const { status } = (await amplify.send(new GetJobCommand({ appId, branchName, jobId }))).job.summary;
    if (status === 'SUCCEED') return jobId;
    if (['FAILED', 'CANCELLED'].includes(status)) throw new Error(`The deployment ${jobId} ended with ${status}.`);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  throw new Error(`The deployment ${jobId} did not end in time.`);
}

/** The site must answer with the page of this build, also for an address that exists only in the app. */
async function checkSite(url, page) {
  for (const path of ['/', '/events/example/seating']) {
    const response = await fetch(`${url}${path}`, { cache: 'no-store' });
    if (response.status !== 200 || (await response.text()) !== page) throw new Error(`${url}${path} answers ${response.status} without the new page.`);
    if (!response.headers.get('strict-transport-security')) throw new Error(`${url}${path} has no security headers.`);
  }
}

async function isOriginAllowed(apiUrl, origin) {
  const { headers } = await fetch(`${apiUrl}/events`, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization' } });
  return headers.get('access-control-allow-origin') === origin;
}

await runScript(async () => {
  const { region } = await requireProjectSession();
  const outputs = await readOutputs();
  const webApp = buildOnly ? null : await readWebApp();
  const files = build(webSettings(outputs));
  if (!webApp) return;

  const jobId = await upload(new AmplifyClient({ region }), webApp, files);
  await checkSite(webApp.url, files.get('index.html').toString());
  console.log(`\nDeployment ${jobId}: ${files.size} files are online at ${webApp.url}`);
  if (!(await isOriginAllowed(outputs.ApiUrl, webApp.url))) {
    throw new SetupError(`The API does not accept this site yet. Set "WebAppOrigin=${webApp.url}" in infra/samconfig.toml and run "npm run aws:deploy".`);
  }
  console.log('The API accepts requests from this site.');
});
