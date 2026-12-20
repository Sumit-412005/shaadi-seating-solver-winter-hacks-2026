import { errorFields } from '../utils/logger.js';

/** Errors after which a task is repeated. Every task can run twice, see `optimizationWorkflow.js`. */
const RETRYABLE_ERRORS = new Set(['PartialWriteError']);
const MAX_ATTEMPTS = 3;
const FIRST_RETRY_DELAY_MS = 2000;

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Task inputs and results are JSON documents, as between Step Functions and Lambda. */
const asJson = (value) => JSON.parse(JSON.stringify(value));

/**
 * Run the optimization workflow in this process, with the transitions of the Step Functions state machine
 * (`ARCHITECTURE.md` §10.1, §11.3). It is made for development and tests: nothing survives the end of the
 * process.
 *
 * @param {ReturnType<typeof import('../app.js').createWorkflowTasks>} tasks
 * @param {{ eventId: string, jobId: string }} input
 * @param {{ sleep?: (ms: number) => Promise<void> }} [options]
 * @returns {Promise<{ status: string }>} Final status of the job.
 */
export async function runOptimizationWorkflow(tasks, { eventId, jobId }, { sleep = defaultSleep } = {}) {
  let state = { eventId, jobId };
  const run = async (task) => {
    for (let attempt = 1; ; attempt++) {
      try {
        state = { ...state, ...asJson(await tasks[task](asJson(state))) };
        return;
      } catch (error) {
        if (!RETRYABLE_ERRORS.has(error.name) || attempt >= MAX_ATTEMPTS) throw error;
        await sleep(FIRST_RETRY_DELAY_MS * 2 ** (attempt - 1));
      }
    }
  };
  try {
    await run('loadAndCheckFeasibility');
    if (state.check === 'FEASIBLE') await run('optimizeAndStagePlan');
    if (state.solve === 'STAGED') await run('verifyStagedPlan');
    await run('finalizeJob');
    return { status: state.status };
  } catch (error) {
    return tasks.markJobFailed({ eventId, jobId, error: { Error: error.name } });
  }
}

/**
 * Work that goes on after a request has been answered.
 * @param {{ logger: ReturnType<typeof import('../utils/logger.js').createLogger> }} options
 */
export function createBackgroundWork({ logger }) {
  const running = new Set();
  return {
    /** @param {() => Promise<unknown>} work @param {object} context  Log fields. */
    start(work, context) {
      const done = new Promise((resolve) => setImmediate(resolve))
        .then(work)
        .catch((error) => logger.error('Background work failed.', { ...context, ...errorFields(error) }))
        .finally(() => running.delete(done));
      running.add(done);
    },

    /** Resolves when nothing is running any more. */
    async idle() {
      while (running.size > 0) await Promise.all(running);
    },
  };
}
