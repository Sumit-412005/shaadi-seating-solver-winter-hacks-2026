import { DOMAIN_LIMITS, OPTIMIZATION_MODE, isNonEmptyBoundedString, isOptionalBoundedString } from '@shaadi/domain';
import { assertNoIssues, isObject, pick, unknownFieldIssues, versionIssues } from './fields.js';
import { budgetIssues, clampBudget, seedIssues, weightIssues } from './optimizerInput.js';

const EVENT_FIELDS = ['name', 'eventDate', 'venueName', 'defaultTableCapacity', 'optimizerDefaults'];
const REQUIRED_FIELDS = ['name', 'eventDate'];
const MODES = Object.values(OPTIMIZATION_MODE);

/** `YYYY-MM-DD`, and a day that exists. */
function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function optimizerDefaultsIssues(defaults) {
  if (!isObject(defaults)) return [{ code: 'INVALID_OPTIMIZER_DEFAULTS', field: 'optimizerDefaults', message: '"optimizerDefaults" must be an object.' }];
  const { weights, budget, seed } = defaults;
  const path = 'optimizerDefaults';
  return [
    ...unknownFieldIssues(defaults, ['weights', 'budget', 'seed'], `${path}.`),
    ...(weights === undefined
      ? []
      : isObject(weights)
        ? [
            ...unknownFieldIssues(weights, MODES, `${path}.weights.`),
            ...MODES.filter((mode) => Object.hasOwn(weights, mode)).flatMap((mode) => weightIssues(weights[mode], `${path}.weights.${mode}`)),
          ]
        : [{ code: 'INVALID_WEIGHTS', field: `${path}.weights`, message: 'The weights must be an object with the keys FULL and INCREMENTAL.' }]),
    ...(budget === undefined ? [] : budgetIssues(budget, `${path}.budget`)),
    ...(seed === undefined ? [] : seedIssues(seed, `${path}.seed`)),
  ];
}

const { MAX_NAME_LENGTH, TABLE_MIN_CAPACITY, TABLE_MAX_CAPACITY } = DOMAIN_LIMITS;

/** Checks per field; they only run for fields that the input has. */
const CHECKS = Object.freeze({
  name: (value) =>
    isNonEmptyBoundedString(value, MAX_NAME_LENGTH)
      ? []
      : [{ code: 'INVALID_STRING', field: 'name', message: `The event needs a name of at most ${MAX_NAME_LENGTH} characters.` }],
  eventDate: (value) =>
    isCalendarDate(value) ? [] : [{ code: 'INVALID_DATE', field: 'eventDate', message: 'The event date must be a calendar date in the form YYYY-MM-DD.' }],
  venueName: (value) =>
    typeof value === 'string' && isOptionalBoundedString(value, MAX_NAME_LENGTH)
      ? []
      : [{ code: 'INVALID_STRING', field: 'venueName', message: `The venue name must be a text of at most ${MAX_NAME_LENGTH} characters.` }],
  defaultTableCapacity: (value) =>
    Number.isInteger(value) && value >= TABLE_MIN_CAPACITY && value <= TABLE_MAX_CAPACITY
      ? []
      : [{ code: 'INVALID_TABLE_CAPACITY', field: 'defaultTableCapacity', message: `The default table capacity must be an integer from ${TABLE_MIN_CAPACITY} to ${TABLE_MAX_CAPACITY}.` }],
  optimizerDefaults: optimizerDefaultsIssues,
});

const fieldIssues = (input) => EVENT_FIELDS.filter((field) => Object.hasOwn(input, field)).flatMap((field) => CHECKS[field](input[field]));

function valuesOf(input) {
  const values = pick(input, EVENT_FIELDS);
  const budget = values.optimizerDefaults?.budget;
  return budget ? { ...values, optimizerDefaults: { ...values.optimizerDefaults, budget: clampBudget(budget) } } : values;
}

/** @param {object} input @returns {object} The event fields of a create request. */
export function parseNewEvent(input) {
  assertNoIssues('The event is not valid.', [
    ...unknownFieldIssues(input, EVENT_FIELDS),
    ...REQUIRED_FIELDS.filter((field) => !Object.hasOwn(input, field)).map((field) => ({ code: 'REQUIRED_FIELD', field, message: `"${field}" is required.` })),
    ...fieldIssues(input),
  ]);
  return valuesOf(input);
}

/** @param {object} input @returns {{ version: number, values: object }} */
export function parseEventUpdate(input) {
  assertNoIssues('The change of the event is not valid.', [
    ...unknownFieldIssues(input, [...EVENT_FIELDS, 'version']),
    ...versionIssues(input.version),
    ...fieldIssues(input),
  ]);
  return { version: input.version, values: valuesOf(input) };
}
