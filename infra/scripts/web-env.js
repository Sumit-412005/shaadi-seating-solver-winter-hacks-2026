/** Writes the public settings of the deployed backend to `apps/web/.env.local`: `npm run web:env`. */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { requireProjectSession, runScript } from './lib/session.js';
import { readOutputs, webSettings } from './lib/stacks.js';

await runScript(async () => {
  await requireProjectSession();
  const settings = webSettings(await readOutputs());
  writeFileSync(
    fileURLToPath(new URL('../../apps/web/.env.local', import.meta.url)),
    `# Written by "npm run web:env". Public settings of the deployed development stack.\n${Object.entries(settings).map(([name, value]) => `${name}=${value}\n`).join('')}`,
  );
  console.log(`apps/web/.env.local now points to ${settings.VITE_API_URL}`);
});
