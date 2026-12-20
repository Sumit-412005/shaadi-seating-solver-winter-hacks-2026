import { createEventRepository } from './eventRepository.js';
import { createFamilyRepository } from './familyRepository.js';
import { createGuestRepository } from './guestRepository.js';
import { createHistoryRepository } from './historyRepository.js';
import { createImportRepository } from './importRepository.js';
import { createJobRepository } from './jobRepository.js';
import { createPlanRepository } from './planRepository.js';
import { createRelationshipRepository } from './relationshipRepository.js';
import { createTableRepository } from './tableRepository.js';

/**
 * All repositories on one table. Which table it is (DynamoDB or memory) is decided here and nowhere else.
 * @param {{ table: import('../table/actions.js').TableGateway, batchOptions?: object }} config
 */
export function createRepositories({ table, batchOptions }) {
  return {
    events: createEventRepository(table, batchOptions),
    families: createFamilyRepository(table),
    guests: createGuestRepository(table),
    relationships: createRelationshipRepository(table),
    tables: createTableRepository(table),
    plans: createPlanRepository(table, batchOptions),
    jobs: createJobRepository(table),
    imports: createImportRepository(table, batchOptions),
    history: createHistoryRepository(table),
  };
}
