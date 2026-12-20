import { InputValidationError } from '@shaadi/domain';

/**
 * One problem of a request, in the shape of the domain's validation issues.
 * @typedef {{ code: string, message: string, field?: string }} Issue
 */

/** @param {unknown} value @returns {value is Record<string, unknown>} */
export const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The given fields of an input, without the ones it does not have. */
export const pick = (input, fields) => Object.fromEntries(fields.filter((field) => Object.hasOwn(input, field)).map((field) => [field, input[field]]));

/**
 * Unknown and read-only fields are errors. A misspelled `requiresWheelchiar` that was silently ignored
 * would seat a wheelchair user in the wrong place.
 * @param {object} input
 * @param {Array<string>} allowed
 * @param {string} [path]
 * @returns {Array<Issue>}
 */
export const unknownFieldIssues = (input, allowed, path = '') =>
  Object.keys(input)
    .filter((field) => !allowed.includes(field))
    .map((field) => ({ code: 'UNKNOWN_FIELD', field: `${path}${field}`, message: `"${field}" is unknown or cannot be set here.` }));

/** The `version` that the client read together with the record. @returns {Array<Issue>} */
export const versionIssues = (version, field = 'version') =>
  Number.isSafeInteger(version) && version >= 1 ? [] : [{ code: 'INVALID_VERSION', field, message: `"${field}" must be the version of the record as it was last read.` }];

/** @returns {Array<Issue>} */
export const booleanIssues = (input, fields) =>
  fields
    .filter((field) => input[field] !== undefined && typeof input[field] !== 'boolean')
    .map((field) => ({ code: 'INVALID_BOOLEAN', field, message: `"${field}" must be true or false.` }));

/**
 * Reject the request with all its problems at once.
 * @param {string} message
 * @param {Array<Issue>} issues
 */
export function assertNoIssues(message, issues) {
  if (issues.length > 0) throw new InputValidationError(message, issues);
}
