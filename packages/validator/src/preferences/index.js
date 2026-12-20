import { sp01Family } from './sp01Family.js';
import { sp02Friends } from './sp02Friends.js';
import { sp03PreferredZone } from './sp03PreferredZone.js';
import { sp04Utilization } from './sp04Utilization.js';
import { sp05Stability } from './sp05Stability.js';

/**
 * Ordered registry of all five soft preferences (`SP-01`..`SP-05`).
 */
export const SOFT_PREFERENCES = Object.freeze([
  sp01Family,
  sp02Friends,
  sp03PreferredZone,
  sp04Utilization,
  sp05Stability,
]);

export { combineScores, resolveWeights } from './normalize.js';
