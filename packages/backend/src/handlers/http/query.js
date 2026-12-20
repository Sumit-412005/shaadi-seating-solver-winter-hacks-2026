import { InputValidationError } from '@shaadi/domain';
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '../../config.js';

const MAX_TEXT_LENGTH = 200;

/**
 * Parser of one query parameter. `parse` returns `undefined` for a value that is not allowed.
 * @typedef {{ expected: string, parse: (value: string) => unknown }} QueryParameter
 */

/** @type {QueryParameter} */
export const text = { expected: `a text of at most ${MAX_TEXT_LENGTH} characters`, parse: (value) => (value.length <= MAX_TEXT_LENGTH ? value : undefined) };

/** @type {QueryParameter} */
export const flag = { expected: 'true or false', parse: (value) => (value === 'true' ? true : value === 'false' ? false : undefined) };

/** @param {Record<string, string>} values  An enumeration. @returns {QueryParameter} */
export const oneOf = (values) => {
  const allowed = Object.values(values);
  return { expected: `one of ${allowed.join(', ')}`, parse: (value) => (allowed.includes(value) ? value : undefined) };
};

/** @type {QueryParameter} */
const pageSize = {
  expected: `an integer from 1 to ${MAX_PAGE_SIZE}`,
  parse: (value) => (/^\d{1,4}$/.test(value) && Number(value) >= 1 && Number(value) <= MAX_PAGE_SIZE ? Number(value) : undefined),
};

/** Parameters of the lists that come in pages. `cursor` is the `nextCursor` of the previous page. */
export const PAGE_PARAMETERS = Object.freeze({ limit: pageSize, cursor: text });

/** @param {object} query @returns {object} The query with the default page size. */
export const withPageSize = (query) => ({ limit: DEFAULT_PAGE_SIZE, ...query });

/**
 * Read a query string. Unknown and repeated parameters are errors: a filter with a misspelled name would
 * otherwise silently return everything.
 * @param {string} rawQueryString
 * @param {Record<string, QueryParameter>} parameters
 * @returns {Record<string, unknown>} Only the parameters that are present.
 */
export function parseQuery(rawQueryString, parameters) {
  const given = new URLSearchParams(rawQueryString);
  const query = {};
  const issues = [];
  for (const name of new Set(given.keys())) {
    const values = given.getAll(name);
    if (!Object.hasOwn(parameters, name)) {
      issues.push({ code: 'UNKNOWN_PARAMETER', field: name, message: `"${name}" is not a parameter of this route.` });
    } else if (values.length > 1) {
      issues.push({ code: 'REPEATED_PARAMETER', field: name, message: `"${name}" can only be given once.` });
    } else {
      const value = parameters[name].parse(values[0]);
      if (value === undefined) issues.push({ code: 'INVALID_PARAMETER', field: name, message: `"${name}" must be ${parameters[name].expected}.` });
      else query[name] = value;
    }
  }
  if (issues.length > 0) throw new InputValidationError('The query parameters are not valid.', issues);
  return query;
}
