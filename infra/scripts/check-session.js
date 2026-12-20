/** Stops `npm run aws:deploy` if the AWS session is missing, belongs to the root user or is for another region. */
import { requireProjectSession, runScript } from './lib/session.js';

await runScript(async () => void (await requireProjectSession()));
