import { optimizeSeating, reoptimizeSeating } from '@shaadi/optimizer';
import { createCleanupHandler } from './handlers/async/cleanupEvent.js';
import { createRouter } from './handlers/http/router.js';
import { createRoutes } from './handlers/http/routes/index.js';
import { createTaskHandlers } from './handlers/stepFunctions/taskHandlers.js';
import { assertPort, assertRepositories } from './ports.js';
import { createServiceContext, createServices } from './services/index.js';
import { createOptimizationWorkflow } from './services/optimizationWorkflow.js';
import { createIdGenerator } from './utils/ids.js';
import { createLogger } from './utils/logger.js';

/**
 * @typedef {Object} AppOptions
 * @property {import('./ports.js').Repositories} repositories
 * @property {() => number} [clock]  Milliseconds since 1970.
 * @property {(prefix: string) => string} [newId]
 * @property {ReturnType<typeof createLogger>} [logger]
 */

/** @param {AppOptions} options */
function createContext({ repositories, clock = Date.now, newId = createIdGenerator({ clock }), logger = createLogger() }) {
  assertRepositories(repositories);
  return { clock, ...createServiceContext({ repositories, now: () => new Date(clock()).toISOString(), newId, logger }) };
}

/**
 * The HTTP API as one function: API Gateway HTTP API event in, response out.
 * @param {AppOptions & {
 *   workflow: import('./ports.js').WorkflowStarter,
 *   cleanup: import('./ports.js').CleanupRequester,
 *   authenticate?: Parameters<typeof createRouter>[0]['authenticate']
 * }} options  Without `authenticate`, the caller is who API Gateway's JWT authorizer has verified.
 */
export function createApi({ workflow, cleanup, authenticate, ...options }) {
  assertPort('workflow', workflow, ['start']);
  assertPort('cleanup', cleanup, ['request']);
  const { clock, ...context } = createContext(options);
  return createRouter({ routes: createRoutes(createServices({ ...context, workflow, cleanup })), authenticate, logger: context.logger, clock });
}

/**
 * The tasks of the optimization workflow.
 * @param {AppOptions & { optimizer?: { optimizeSeating: Function, reoptimizeSeating: Function } }} options
 */
export function createWorkflowTasks({ optimizer = { optimizeSeating, reoptimizeSeating }, ...options }) {
  assertPort('optimizer', optimizer, ['optimizeSeating', 'reoptimizeSeating']);
  const { clock, ...context } = createContext(options);
  return createTaskHandlers(createOptimizationWorkflow({ ...context, optimizer }), { logger: context.logger, clock });
}

/**
 * The background deletion of events.
 * @param {AppOptions} options
 */
export function createEventCleanup(options) {
  const { clock, repositories, logger } = createContext(options);
  return createCleanupHandler({ events: repositories.events, logger, clock });
}
