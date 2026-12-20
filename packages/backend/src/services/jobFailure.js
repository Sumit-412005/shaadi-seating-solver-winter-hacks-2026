/**
 * Technical failures of a job (`JOB_STATUS.FAILED`), with the text for the planner. That no plan is
 * possible, or that none was found, is not a failure: those outcomes have job statuses of their own.
 */
const MESSAGE = Object.freeze({
  WORKFLOW_START_FAILED: 'The optimization could not be started. Try again.',
  WORKFLOW_TIMEOUT: 'The optimization took too long and was stopped. Try again with a smaller budget.',
  WORKFLOW_TASK_FAILED: 'The optimization stopped because of an internal error. Try again.',
  INPUT_CHANGED_DURING_RUN: 'The event data changed during the optimization, and the new plan does not fit it any more. Start the optimization again.',
  VERIFICATION_FAILED: 'The new plan was not stored correctly, so it cannot be used. Start the optimization again.',
});

/**
 * @param {keyof typeof MESSAGE} errorCode
 * @returns {{ errorCode: string, errorMessage: string }} Fields of the job.
 */
export const jobFailure = (errorCode) => ({ errorCode, errorMessage: MESSAGE[errorCode] });
