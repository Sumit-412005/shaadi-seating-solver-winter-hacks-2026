import { DEFAULT_OPTIMIZER_BUDGET, ENUM_VALUE_SETS, OPTIMIZATION_MODE, validateWeights } from '@shaadi/domain';
import { BUDGET_MAXIMA } from '../config.js';
import { assertNoIssues, booleanIssues, isObject, pick, unknownFieldIssues } from './fields.js';

const BUDGET_FIELDS = Object.keys(DEFAULT_OPTIMIZER_BUDGET);

/** The same minima as in the optimizer, which rejects anything below them. */
const BUDGET_MINIMA = Object.freeze({ restarts: 1, iterationsPerRestart: 0, incrementalIterations: 0, plateauIterations: 1, maxRepairSteps: 0 });

/** @returns {Array<import('./fields.js').Issue>} */
export const seedIssues = (seed, field) =>
  Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff ? [] : [{ code: 'INVALID_SEED', field, message: 'The seed must be an integer from 0 to 4294967295.' }];

/** @returns {Array<import('./fields.js').Issue>} */
export const weightIssues = (weights, field) =>
  validateWeights(weights).errors.map((issue) => ({ ...issue, field: issue.field ? `${field}.${issue.field}` : field }));

/** @returns {Array<import('./fields.js').Issue>} */
export function budgetIssues(budget, field) {
  if (!isObject(budget)) return [{ code: 'INVALID_BUDGET', field, message: 'The budget must be an object.' }];
  return [
    ...unknownFieldIssues(budget, BUDGET_FIELDS, `${field}.`),
    ...BUDGET_FIELDS.filter((name) => Object.hasOwn(budget, name) && !(Number.isSafeInteger(budget[name]) && budget[name] >= BUDGET_MINIMA[name])).map((name) => ({
      code: 'INVALID_BUDGET',
      field: `${field}.${name}`,
      message: `"${name}" must be an integer of at least ${BUDGET_MINIMA[name]}.`,
    })),
  ];
}

/** Reduce a valid budget to the server's maxima. */
export const clampBudget = (budget) => Object.fromEntries(Object.entries(budget).map(([name, value]) => [name, Math.min(value, BUDGET_MAXIMA[name])]));

/**
 * Check the body of an optimization request.
 * @param {object} input
 * @param {{ canChooseBaseline: boolean }} options  `true` for `/reoptimize`, which also takes a mode.
 * @returns {{ mode: 'FULL'|'INCREMENTAL', baselinePlanId: string|undefined, options: object }}
 *   `options` has only what the request set; the event's defaults fill the rest.
 */
export function parseOptimizationRequest(input, { canChooseBaseline }) {
  const optionFields = ['seed', 'weights', 'budget', 'preserveLocked', 'activateOnSuccess'];
  const mode = canChooseBaseline ? (input.mode ?? OPTIMIZATION_MODE.INCREMENTAL) : OPTIMIZATION_MODE.FULL;
  const { baselinePlanId } = input;
  assertNoIssues('The optimization request is not valid.', [
    ...unknownFieldIssues(input, canChooseBaseline ? [...optionFields, 'mode', 'baselinePlanId'] : optionFields),
    ...(ENUM_VALUE_SETS.OPTIMIZATION_MODE.has(mode) ? [] : [{ code: 'INVALID_ENUM', field: 'mode', message: '"mode" must be INCREMENTAL or FULL.' }]),
    ...(baselinePlanId === undefined || typeof baselinePlanId === 'string' ? [] : [{ code: 'INVALID_ID', field: 'baselinePlanId', message: '"baselinePlanId" must be the ID of a plan.' }]),
    ...(input.seed === undefined ? [] : seedIssues(input.seed, 'seed')),
    ...(input.weights === undefined ? [] : weightIssues(input.weights, 'weights')),
    ...(input.budget === undefined ? [] : budgetIssues(input.budget, 'budget')),
    ...booleanIssues(input, ['preserveLocked', 'activateOnSuccess']),
  ]);
  const options = pick(input, optionFields);
  return { mode, baselinePlanId, options: options.budget ? { ...options, budget: clampBudget(options.budget) } : options };
}
