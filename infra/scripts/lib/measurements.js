/** What the deployed smoke test measures, from the answers of the AWS services. */

const round = (value) => Math.round(value);
const sorted = (values) => [...values].sort((a, b) => a - b);
/** Nearest rank. */
const quantile = (values, q) => sorted(values)[Math.max(1, Math.ceil(q * values.length)) - 1];

/** `GET /events/evt_01…/plans/pln_01…` without its IDs and query. */
const routeOf = ({ method, path }) => `${method} ${path.replace(/\?.*/, '').replace(/\/[a-z]{3}_[^/]+/g, '/{id}').replace(/(relationships)\/[^/]+/, '$1/{id}')}`;

/**
 * @param {Array<{ method: string, path: string, status: number, ms: number }>} responses
 * @returns {Array<Array<string|number>>} One row for each kind of successful request.
 */
export const summarizeTimes = (responses) =>
  [...Map.groupBy(responses.filter((r) => r.status < 400), routeOf)]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([route, list]) => {
      const times = list.map((r) => r.ms);
      return [route, list.length, round(quantile(times, 0.5)), round(quantile(times, 0.95)), round(Math.max(...times))];
    });

/**
 * @param {Array<{ timestamp: Date, type: string, stateEnteredEventDetails?: { name: string, input?: string }, stateExitedEventDetails?: { name: string, output?: string } }>} events
 *   History of one execution, oldest first.
 */
export function summarizeHistory(events) {
  const at = ({ timestamp }) => new Date(timestamp).getTime();
  const entered = events.filter((e) => e.stateEnteredEventDetails);
  const payloads = events.flatMap((e) => [e.stateEnteredEventDetails?.input, e.stateExitedEventDetails?.output]).filter(Boolean);
  return {
    totalMs: at(events.at(-1)) - at(events[0]),
    transitions: entered.length,
    largestPayloadBytes: Math.max(0, ...payloads.map((text) => Buffer.byteLength(text))),
    states: entered
      .filter((e) => e.type === 'TaskStateEntered')
      .map((start) => {
        const { name } = start.stateEnteredEventDetails;
        const end = events.find((e) => e.stateExitedEventDetails?.name === name && at(e) >= at(start));
        return { name, ms: end ? at(end) - at(start) : Number.NaN };
      }),
  };
}

/**
 * @param {Array<{ mode: string, totalMs: number, solverMs: number, execution: { totalMs: number } }>} jobs
 * @returns {Array<Array<string|number>>} For each mode: the number of jobs, then median, 95th percentile and
 *   maximum of the whole job (from its request to its stored result), of the execution and of the solver.
 */
export const summarizeJobs = (jobs) =>
  [...Map.groupBy(jobs, (job) => job.mode)]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([mode, list]) => [
      mode,
      list.length,
      ...[(job) => job.totalMs, (job) => job.execution.totalMs, (job) => job.solverMs].map((timeOf) => {
        const times = list.map(timeOf);
        return [quantile(times, 0.5), quantile(times, 0.95), Math.max(...times)].map(round).join(' / ');
      }),
    ]);

/**
 * @param {Array<{ logStreamName: string, message: string }>} messages  `platform.report` records in JSON. The
 *   stream name has the function: `2026/12/19/shaadi-seating-dev-api[$LATEST]…`.
 * @returns {Array<Array<string|number>>} One row for each function.
 */
export const summarizeLambdaReports = (messages) =>
  [...Map.groupBy(messages, ({ logStreamName }) => logStreamName.replace(/^(\d+\/)+/, '').replace(/\[.*/, ''))]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, list]) => {
      const metrics = list.map(({ message }) => JSON.parse(message).record.metrics);
      const durations = metrics.map((m) => m.durationMs);
      const inits = metrics.map((m) => m.initDurationMs).filter((ms) => ms !== undefined);
      return [name, list.length, round(quantile(durations, 0.5)), round(Math.max(...durations)), inits.length, inits.length > 0 ? round(Math.max(...inits)) : '', metrics[0].memorySizeMB, Math.max(...metrics.map((m) => m.maxMemoryUsedMB))];
    });

/** Text with aligned columns. @param {Array<string>} header @param {Array<Array<string|number>>} rows */
export function toTable(header, rows) {
  const cells = [header, ...rows].map((row) => row.map(String));
  const widths = header.map((_, i) => Math.max(...cells.map((row) => row[i].length)));
  return cells.map((row) => row.map((cell, i) => (i === 0 ? cell.padEnd(widths[i]) : cell.padStart(widths[i]))).join('  ')).join('\n');
}
