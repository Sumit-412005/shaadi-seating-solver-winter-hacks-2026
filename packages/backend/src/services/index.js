import { createAdjustmentService } from './adjustmentService.js';
import { createEventAccess } from './eventAccess.js';
import { createEventService } from './eventService.js';
import { createFamilyService } from './familyService.js';
import { createGuestService } from './guestService.js';
import { createHistoryEntries } from './historyEntries.js';
import { createHistoryService } from './historyService.js';
import { createImportService } from './importService.js';
import { createOptimizationService } from './optimizationService.js';
import { createPlanActivation } from './planActivation.js';
import { createPlanReview } from './planReview.js';
import { createPlanService } from './planService.js';
import { createRelationshipService } from './relationshipService.js';
import { createTableService } from './tableService.js';

/**
 * What the services work with. Methods of the services take the caller first, then the IDs of the path,
 * then the request body or the filters.
 *
 * @typedef {Object} ServiceContext
 * @property {import('../ports.js').Repositories} repositories
 * @property {ReturnType<typeof createEventAccess>} access
 * @property {ReturnType<typeof createHistoryEntries>} history  Builds history entries; reading them is `repositories.history`.
 * @property {ReturnType<typeof createPlanReview>} planReview
 * @property {ReturnType<typeof createPlanActivation>} planActivation
 * @property {() => string} now  Current time as an ISO string.
 * @property {(prefix: string) => string} newId
 * @property {ReturnType<typeof import('../utils/logger.js').createLogger>} logger
 * @property {import('../ports.js').WorkflowStarter} [workflow]  Only for the API.
 * @property {import('../ports.js').CleanupRequester} [cleanup]  Only for the API.
 * @property {{ optimizeSeating: Function, reoptimizeSeating: Function }} [optimizer]  Only for the workflow tasks.
 */

/**
 * @param {Pick<ServiceContext, 'repositories'|'now'|'newId'|'logger'>} base
 * @returns {ServiceContext} Without the parts that only the API or only the workflow tasks have.
 */
export function createServiceContext(base) {
  const { repositories, now, newId } = base;
  const history = createHistoryEntries({ now, newId });
  const planReview = createPlanReview(repositories);
  return { ...base, access: createEventAccess(repositories.events), history, planReview, planActivation: createPlanActivation({ planReview, history, now }) };
}

/**
 * The use cases behind the HTTP API.
 * @param {ServiceContext} context
 */
export const createServices = (context) => ({
  events: createEventService(context),
  families: createFamilyService(context),
  guests: createGuestService(context),
  relationships: createRelationshipService(context),
  tables: createTableService(context),
  imports: createImportService(context),
  optimization: createOptimizationService(context),
  plans: createPlanService(context),
  adjustments: createAdjustmentService(context),
  history: createHistoryService(context),
});
