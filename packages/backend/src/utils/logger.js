const LEVELS = Object.freeze({ debug: 10, info: 20, warn: 30, error: 40, silent: 100 });

/**
 * The only fields that can be logged. Guest names and dietary notes are personal data (`ARCHITECTURE.md`
 * §12), so a field has to be listed here before its value can reach a log.
 */
const LOGGABLE_FIELDS = new Set([
  'requestId', 'eventId', 'jobId', 'planId', 'importId',
  'method', 'route', 'statusCode', 'code',
  'task', 'check', 'solve', 'verify', 'status', 'outcome', 'inputDataVersion', 'assignmentCount',
  'durationMs', 'iterations', 'terminationReason', 'deletedItems',
  'errorName', 'errorMessage', 'stack',
]);

const MAX_TEXT_LENGTH = 4000;

/** @param {unknown} value */
const isPlain = (value) => value === null || ['string', 'number', 'boolean'].includes(typeof value);

/**
 * Structured JSON logs, one object per line (`NFR-09`). A field that may not be logged is left out, and
 * only its name is recorded in `omitted`, so the mistake shows.
 *
 * @param {{ level?: keyof typeof LEVELS, write?: (line: string) => void, now?: () => string }} [options]
 */
export function createLogger({ level = 'info', write = (line) => process.stdout.write(`${line}\n`), now = () => new Date().toISOString() } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;

  const log = (name) => (message, fields = {}) => {
    if (LEVELS[name] < threshold) return;
    const entry = { time: now(), level: name, message };
    const omitted = [];
    for (const [field, value] of Object.entries(fields)) {
      if (value === undefined) continue;
      if (!LOGGABLE_FIELDS.has(field) || !isPlain(value)) omitted.push(field);
      else entry[field] = typeof value === 'string' ? value.slice(0, MAX_TEXT_LENGTH) : value;
    }
    if (omitted.length > 0) entry.omitted = omitted;
    write(JSON.stringify(entry));
  };

  return { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') };
}

/** Log fields of an unexpected error. @param {unknown} error */
export const errorFields = (error) => ({
  errorName: error instanceof Error ? error.name : typeof error,
  errorMessage: error instanceof Error ? error.message : undefined,
  stack: error instanceof Error ? error.stack : undefined,
});
