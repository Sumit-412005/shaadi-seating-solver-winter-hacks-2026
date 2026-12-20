import { createInMemoryTable, createRepositories } from '@shaadi/persistence';
import { createApi, createEventCleanup, createWorkflowTasks } from '../app.js';
import { createLogger } from '../utils/logger.js';
import { createBackgroundWork, runOptimizationWorkflow } from './localWorkflow.js';

/**
 * The whole backend in one process, for development and tests. The HTTP API and the workflow tasks are the
 * ones that will run in AWS. The database is **in memory**: it behaves like the DynamoDB table in the
 * shared contract tests, but nothing is stored when the process ends.
 *
 * @param {{
 *   table?: object, repositories?: import('../ports.js').Repositories, batchOptions?: object,
 *   optimizer?: object, authenticate?: Function, clock?: () => number, newId?: (prefix: string) => string,
 *   logger?: ReturnType<typeof createLogger>, sleep?: (ms: number) => Promise<void>
 * }} [options]  Replacements for single parts, mainly for tests.
 */
export function createLocalBackend({
  table = createInMemoryTable(),
  batchOptions,
  repositories = createRepositories({ table, batchOptions }),
  logger = createLogger(),
  clock,
  newId,
  optimizer,
  authenticate,
  sleep,
} = {}) {
  const app = { repositories, logger, clock, newId };
  const background = createBackgroundWork({ logger });
  const tasks = createWorkflowTasks({ ...app, optimizer });
  const cleanupEvent = createEventCleanup(app);

  const startedJobs = new Set();
  const workflow = {
    async start({ eventId, jobId }) {
      // Step Functions refuses a second execution with the same name, and the name is the job ID.
      if (startedJobs.has(jobId)) throw new Error(`The workflow of job ${jobId} was already started.`);
      startedJobs.add(jobId);
      background.start(() => runOptimizationWorkflow(tasks, { eventId, jobId }, { sleep }), { eventId, jobId });
    },
  };
  const cleanup = {
    async request(eventId) {
      background.start(() => cleanupEvent({ eventId }), { eventId });
    },
  };

  return {
    api: createApi({ ...app, workflow, cleanup, authenticate }),
    tasks,
    cleanupEvent,
    repositories,
    /** Resolves when all jobs and deletions are done. */
    idle: background.idle,
  };
}
