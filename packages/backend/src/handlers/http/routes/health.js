import { ok } from '../../../utils/httpResponse.js';

/** @returns {Array<import('../router.js').Route>} */
export const healthRoutes = () => [{ method: 'GET', path: '/health', public: true, handle: () => ok({ status: 'ok' }) }];
