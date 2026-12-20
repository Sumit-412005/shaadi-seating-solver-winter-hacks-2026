import { ID_PREFIX, InternalInvariantError, isValidEntityId } from '@shaadi/domain';
import { errorFields } from '../../utils/logger.js';

/**
 * The entry points of the Step Functions tasks (`ARCHITECTURE.md` §11.3), one per Lambda function. They
 * check the IDs, log how long a task took, and let every error through, because retrying and failing a job
 * is the decision of the workflow.
 *
 * @param {ReturnType<typeof import('../../services/optimizationWorkflow.js').createOptimizationWorkflow>} workflow
 * @param {{ logger: ReturnType<typeof import('../../utils/logger.js').createLogger>, clock?: () => number }} options
 * @returns {typeof workflow} The same tasks with the same inputs and results.
 */
export function createTaskHandlers(workflow, { logger, clock = Date.now }) {
  const wrap = (task, run) => async (input) => {
    const { eventId, jobId } = input;
    if (!isValidEntityId(eventId, ID_PREFIX.EVENT) || !isValidEntityId(jobId, ID_PREFIX.JOB)) {
      throw new InternalInvariantError(`The task ${task} needs the IDs of an event and a job.`);
    }
    const startedAt = clock();
    const context = { task, eventId, jobId };
    try {
      const result = await run(input);
      logger.info('Task finished.', { ...context, ...result, durationMs: clock() - startedAt });
      return result;
    } catch (error) {
      logger.error('Task failed.', { ...context, durationMs: clock() - startedAt, ...errorFields(error) });
      throw error;
    }
  };
  return Object.fromEntries(Object.entries(workflow).map(([task, run]) => [task, wrap(task, run)]));
}
