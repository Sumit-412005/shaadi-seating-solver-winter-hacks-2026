import {
  DEFAULT_OPTIMIZER_BUDGET,
  DEFAULT_WEIGHTS,
  ID_PREFIX,
  JOB_STATUS,
  OPTIMIZATION_MODE,
} from '../enums.js';
import { generateId } from '../ids.js';

/**
 * @typedef {Object} OptimizationJob
 * @property {string} id
 * @property {string} eventId
 * @property {string} ownerId
 * @property {'FULL'|'INCREMENTAL'} mode
 * @property {string|null} baselinePlanId
 * @property {{ seed: number, weights: Record<string, number>, budget: object, preserveLocked: boolean, activateOnSuccess: boolean }} options
 * @property {string} status
 * @property {object|null} feasibilityReport
 * @property {number|null} inputDataVersion  `dataVersion` of the event that the report belongs to. A later change of the event can make the result outdated.
 * @property {object|null} diagnostics
 * @property {string|null} resultPlanId
 * @property {string|null} errorCode
 * @property {string|null} errorMessage
 * @property {string|null} executionArn
 * @property {{ queuedAt: string, startedAt: string|null, finishedAt: string|null, computeMs: number|null }} timings
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * Create an OptimizationJob entity with canonical defaults.
 * @param {Partial<OptimizationJob> & { eventId: string, ownerId: string }} input
 * @returns {OptimizationJob}
 */
export function createOptimizationJob(input) {
  const now = input.createdAt ?? new Date().toISOString();
  const mode = input.mode ?? OPTIMIZATION_MODE.FULL;
  const opts = input.options ?? {};

  return {
    id: input.id ?? generateId(ID_PREFIX.JOB),
    eventId: input.eventId,
    ownerId: input.ownerId,
    mode,
    baselinePlanId: input.baselinePlanId ?? null,
    options: {
      seed: opts.seed ?? 20261218,
      weights: { ...DEFAULT_WEIGHTS[mode], ...(opts.weights ?? {}) },
      budget: { ...DEFAULT_OPTIMIZER_BUDGET, ...(opts.budget ?? {}) },
      preserveLocked: opts.preserveLocked ?? true,
      activateOnSuccess: opts.activateOnSuccess ?? false,
    },
    status: input.status ?? JOB_STATUS.QUEUED,
    feasibilityReport: input.feasibilityReport ?? null,
    inputDataVersion: input.inputDataVersion ?? null,
    diagnostics: input.diagnostics ?? null,
    resultPlanId: input.resultPlanId ?? null,
    errorCode: input.errorCode ?? null,
    errorMessage: input.errorMessage ?? null,
    executionArn: input.executionArn ?? null,
    timings: {
      queuedAt: input.timings?.queuedAt ?? now,
      startedAt: input.timings?.startedAt ?? null,
      finishedAt: input.timings?.finishedAt ?? null,
      computeMs: input.timings?.computeMs ?? null,
    },
    createdAt: now,
    updatedAt: input.updatedAt ?? now,
  };
}
