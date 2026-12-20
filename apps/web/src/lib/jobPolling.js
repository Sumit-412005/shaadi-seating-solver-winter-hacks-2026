import { isTerminalJobStatus } from '@shaadi/domain';

export const POLL_MS = 1500;
/** The workflow ends every job after some minutes. This is only for the case that the backend never reports an end. */
const MAX_POLLS = 400;
const MAX_FAILED_POLLS = 5;

/** Outcomes that are statements about the guests and tables, and not only about the run. */
const ABOUT_THE_DATA = ['INVALID_INPUT', 'INFEASIBLE', 'NO_SOLUTION_FOUND'];

/**
 * Whether the event has changed since a job has found no plan for it. Jobs that do not know their data version are
 * older than this field, so they count as overtaken.
 * @param {object} job
 * @param {{ dataVersion: number }} summary
 */
export const isOvertaken = (job, { dataVersion }) => ABOUT_THE_DATA.includes(job.status) && (job.inputDataVersion ?? 0) < dataVersion;

const wait = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(timer), reject(signal.reason)), { once: true });
  });

/**
 * Ask the backend for a job until it has ended.
 * @param {{ getJob: (signal: AbortSignal) => Promise<object>, onUpdate: (job: object) => void, signal: AbortSignal, pollMs?: number }} options
 *   `signal` ends the polling, not the job.
 * @returns {Promise<object>} The job in its terminal state.
 */
export async function pollJob({ getJob, onUpdate, signal, pollMs = POLL_MS }) {
  let failed = 0;
  for (let i = 0; i < MAX_POLLS; i++) {
    await wait(pollMs, signal);
    try {
      const job = await getJob(signal);
      failed = 0;
      onUpdate(job);
      if (isTerminalJobStatus(job.status)) return job;
    } catch (error) {
      // The job goes on without us, so one lost answer is no reason to give up.
      const canGoOn = !signal.aborted && (error.status === 0 || error.status === 429 || error.status >= 500);
      failed += 1;
      if (!canGoOn || failed >= MAX_FAILED_POLLS) throw error;
    }
  }
  throw new Error('The optimization did not report a result in time. Look again in a moment.');
}
