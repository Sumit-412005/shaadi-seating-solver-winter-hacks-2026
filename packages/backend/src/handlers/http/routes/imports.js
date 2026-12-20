import { IMPORT_STATUS } from '@shaadi/domain';
import { MAX_IMPORT_BODY_BYTES } from '../../../config.js';
import { multiStatus, ok } from '../../../utils/httpResponse.js';

/** `200` when every row is in the event, `207` when some are missing. */
const importReply = (importJob) => (importJob.status === IMPORT_STATUS.COMPLETED ? ok({ import: importJob }) : multiStatus({ import: importJob }));

/** @param {ReturnType<typeof import('../../../services/index.js').createServices>} services @returns {Array<import('../router.js').Route>} */
export const importRoutes = ({ imports }) => [
  {
    method: 'POST',
    path: '/events/{eventId}/import',
    maxBodyBytes: MAX_IMPORT_BODY_BYTES,
    handle: async ({ caller, params, body }) => importReply(await imports.importDocument(caller, params.eventId, body)),
  },
  { method: 'POST', path: '/events/{eventId}/import/sample', handle: async ({ caller, params, body }) => importReply(await imports.importSample(caller, params.eventId, body)) },
  { method: 'GET', path: '/events/{eventId}/imports/{importId}', handle: async ({ caller, params }) => ok({ import: await imports.get(caller, params.eventId, params.importId) }) },
];
