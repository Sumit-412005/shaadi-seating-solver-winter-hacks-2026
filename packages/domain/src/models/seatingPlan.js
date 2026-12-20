import {
  DEFAULT_OPTIMIZER_BUDGET,
  DEFAULT_WEIGHTS,
  ID_PREFIX,
  OPTIMIZATION_MODE,
  PLAN_STATUS,
  TERMINATION_REASON,
} from '../enums.js';
import { derivePlanIdFromJobId, generateId } from '../ids.js';

/**
 * @typedef {Object} PlanDiffSummary
 * @property {number} added
 * @property {number} removed
 * @property {number} moved
 * @property {number} reseated
 * @property {number} unchanged
 * @property {Array<string>} unlockedDueToInvalidity
 * @property {number} churnRate
 */

/**
 * @typedef {Object} SeatingPlan
 * @property {string} id
 * @property {string} eventId
 * @property {number} planNumber
 * @property {'STAGING'|'DRAFT'|'ACTIVE'|'ARCHIVED'|'ABANDONED'} status
 * @property {'FULL'|'INCREMENTAL'} sourceMode
 * @property {string|null} parentPlanId
 * @property {string|null} jobId
 * @property {number} inputDataVersion
 * @property {{ guests: number, confirmed: number, tables: number, relationships: number }} inputCounts
 * @property {number} expectedAssignmentCount
 * @property {string} optimizerVersion
 * @property {{ seed: number, budget: object, iterations: number, terminationReason: string, computeMs: number, deterministic: boolean }} solverRun
 * @property {{ total: number, components: Record<string, number|null>, weights: Record<string, number> }} scoreBreakdown
 * @property {{ isValid: boolean, violationCount: number, confirmedCount: number, seatedCount: number, validatedAtDataVersion: number }} validationSummary  `seatedCount`: confirmed guests with a seat that exists.
 * @property {PlanDiffSummary|null} diffSummary
 * @property {number} version
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * Create a SeatingPlan entity with canonical defaults.
 * When `jobId` is a valid ULID-based job ID and `id` is omitted, derives `pln_<jobULID>`.
 * @param {Partial<SeatingPlan> & { eventId: string }} input
 * @returns {SeatingPlan}
 */
export function createSeatingPlan(input) {
  const now = input.createdAt ?? new Date().toISOString();
  const sourceMode = input.sourceMode ?? OPTIMIZATION_MODE.FULL;
  const id = input.id ?? (input.jobId ? derivePlanIdFromJobId(input.jobId) : generateId(ID_PREFIX.PLAN));

  return {
    id,
    eventId: input.eventId,
    planNumber: input.planNumber ?? 1,
    status: input.status ?? PLAN_STATUS.STAGING,
    sourceMode,
    parentPlanId: input.parentPlanId ?? null,
    jobId: input.jobId ?? null,
    inputDataVersion: input.inputDataVersion ?? 1,
    inputCounts: {
      guests: input.inputCounts?.guests ?? 0,
      confirmed: input.inputCounts?.confirmed ?? 0,
      tables: input.inputCounts?.tables ?? 0,
      relationships: input.inputCounts?.relationships ?? 0,
    },
    expectedAssignmentCount: input.expectedAssignmentCount ?? 0,
    optimizerVersion: input.optimizerVersion ?? '0.1.0',
    solverRun: {
      seed: input.solverRun?.seed ?? 20261218,
      budget: input.solverRun?.budget ?? { ...DEFAULT_OPTIMIZER_BUDGET },
      iterations: input.solverRun?.iterations ?? 0,
      terminationReason: input.solverRun?.terminationReason ?? TERMINATION_REASON.ITERATION_BUDGET,
      computeMs: input.solverRun?.computeMs ?? 0,
      deterministic: input.solverRun?.deterministic ?? true,
    },
    scoreBreakdown: {
      total: input.scoreBreakdown?.total ?? 0,
      components: input.scoreBreakdown?.components ?? {},
      weights: input.scoreBreakdown?.weights ?? { ...DEFAULT_WEIGHTS[sourceMode] },
    },
    validationSummary: {
      isValid: input.validationSummary?.isValid ?? false,
      violationCount: input.validationSummary?.violationCount ?? 0,
      confirmedCount: input.validationSummary?.confirmedCount ?? 0,
      seatedCount: input.validationSummary?.seatedCount ?? 0,
      validatedAtDataVersion: input.validationSummary?.validatedAtDataVersion ?? (input.inputDataVersion ?? 1),
    },
    diffSummary: input.diffSummary ?? null,
    version: input.version ?? 1,
    createdAt: now,
    updatedAt: input.updatedAt ?? now,
  };
}
