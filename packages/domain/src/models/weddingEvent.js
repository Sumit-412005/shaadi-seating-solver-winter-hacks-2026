import {
  DEFAULT_OPTIMIZER_BUDGET,
  DEFAULT_WEIGHTS,
  EVENT_STATUS,
  ID_PREFIX,
  OPTIMIZATION_MODE,
} from '../enums.js';
import { generateId } from '../ids.js';

/**
 * @typedef {Object} OptimizerDefaults
 * @property {{ FULL: Record<string, number>, INCREMENTAL: Record<string, number> }} weights
 * @property {{ restarts: number, iterationsPerRestart: number, incrementalIterations: number, plateauIterations: number, maxRepairSteps: number }} budget
 * @property {number} seed
 */

/**
 * @typedef {Object} WeddingEvent
 * @property {string} id
 * @property {string} ownerId
 * @property {string} name
 * @property {string} eventDate
 * @property {string} venueName
 * @property {number} defaultTableCapacity
 * @property {'ACTIVE'|'DELETING'} status
 * @property {string|null} activePlanId
 * @property {number} dataVersion
 * @property {number} planCounter
 * @property {OptimizerDefaults} optimizerDefaults
 * @property {number} version
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * Create a WeddingEvent entity with canonical defaults.
 * @param {Partial<WeddingEvent> & { ownerId: string, name: string }} input
 * @returns {WeddingEvent}
 */
export function createWeddingEvent(input) {
  const now = input.createdAt ?? new Date().toISOString();
  const defaults = input.optimizerDefaults ?? {};
  return {
    id: input.id ?? generateId(ID_PREFIX.EVENT),
    ownerId: input.ownerId,
    name: input.name,
    eventDate: input.eventDate ?? now.slice(0, 10),
    venueName: input.venueName ?? '',
    defaultTableCapacity: input.defaultTableCapacity ?? 10,
    status: input.status ?? EVENT_STATUS.ACTIVE,
    activePlanId: input.activePlanId ?? null,
    dataVersion: input.dataVersion ?? 1,
    planCounter: input.planCounter ?? 0,
    optimizerDefaults: {
      weights: {
        [OPTIMIZATION_MODE.FULL]: {
          ...DEFAULT_WEIGHTS[OPTIMIZATION_MODE.FULL],
          ...(defaults.weights?.[OPTIMIZATION_MODE.FULL] ?? {}),
        },
        [OPTIMIZATION_MODE.INCREMENTAL]: {
          ...DEFAULT_WEIGHTS[OPTIMIZATION_MODE.INCREMENTAL],
          ...(defaults.weights?.[OPTIMIZATION_MODE.INCREMENTAL] ?? {}),
        },
      },
      budget: {
        ...DEFAULT_OPTIMIZER_BUDGET,
        ...(defaults.budget ?? {}),
      },
      seed: defaults.seed ?? 20261218,
    },
    version: input.version ?? 1,
    createdAt: now,
    updatedAt: input.updatedAt ?? now,
  };
}
