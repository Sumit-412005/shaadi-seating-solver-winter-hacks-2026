import { createAwsWorkflowTasks } from './app.js';

/**
 * Lambda handlers of the optimization workflow, one function per task. They share one bundle; each function
 * has its own memory, time limit and role.
 */
export const { loadAndCheckFeasibility, optimizeAndStagePlan, verifyStagedPlan, finalizeJob, markJobFailed } = createAwsWorkflowTasks(process.env);
