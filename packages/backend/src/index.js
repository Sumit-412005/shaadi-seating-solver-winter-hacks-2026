/**
 * `@shaadi/backend` public API (`ARCHITECTURE.md` §3, §6, §10): the HTTP API, the workflow tasks and the
 * event cleanup, each as a function that gets its repositories and other ports from outside. The code that
 * connects them with AWS is in `src/aws/`. `src/local/` connects them in one process for development and
 * tests, and is not exported, so a deployment cannot use it by mistake.
 */
export { createApi, createEventCleanup, createWorkflowTasks } from './app.js';
export { ApiError } from './errors.js';
export { callerFromJwtClaims } from './utils/auth.js';
export { createLogger } from './utils/logger.js';
