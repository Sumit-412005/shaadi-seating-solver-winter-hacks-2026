import { eventRoutes } from './events.js';
import { familyRoutes } from './families.js';
import { guestRoutes } from './guests.js';
import { healthRoutes } from './health.js';
import { historyRoutes } from './history.js';
import { importRoutes } from './imports.js';
import { optimizationRoutes } from './optimization.js';
import { planRoutes } from './plans.js';
import { relationshipRoutes } from './relationships.js';
import { tableRoutes } from './tables.js';

/**
 * All routes of the API (`ARCHITECTURE.md` §6.2). They only translate between HTTP and the services.
 * @param {ReturnType<typeof import('../../../services/index.js').createServices>} services
 */
export const createRoutes = (services) =>
  [healthRoutes, eventRoutes, familyRoutes, guestRoutes, relationshipRoutes, tableRoutes, importRoutes, optimizationRoutes, planRoutes, historyRoutes].flatMap((routesOf) =>
    routesOf(services),
  );
