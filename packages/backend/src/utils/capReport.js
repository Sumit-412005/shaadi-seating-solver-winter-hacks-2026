import { InternalInvariantError } from '@shaadi/domain';
import { MAX_REPORT_BYTES } from '../config.js';

/** List lengths to try, until the report is small enough. */
const LIST_LENGTHS = [200, 50, 20, 5, 1];

const byteSize = (value) => Buffer.byteLength(JSON.stringify(value));

/** Copy of a value in which every list has at most `length` entries; `totals` collects the original lengths. */
function shorten(value, length, path, totals) {
  if (Array.isArray(value)) {
    if (value.length > length) totals[path] = value.length;
    return value.slice(0, length).map((entry, i) => shorten(entry, length, `${path}[${i}]`, totals));
  }
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, shorten(entry, length, path ? `${path}.${name}` : name, totals)]));
}

/**
 * Make a report fit into its database item. A report that is small enough is returned unchanged. Otherwise
 * its lists are shortened, and `truncatedLists` gives the original length of each shortened list.
 *
 * @template {object|null} T
 * @param {T} report
 * @param {number} [maxBytes]
 * @returns {T}
 */
export function capReport(report, maxBytes = MAX_REPORT_BYTES) {
  if (report === null || byteSize(report) <= maxBytes) return report;
  for (const length of LIST_LENGTHS) {
    const totals = {};
    const shortened = { ...shorten(report, length, '', totals), truncatedLists: totals };
    if (byteSize(shortened) <= maxBytes) return shortened;
  }
  throw new InternalInvariantError('A report is too large to be stored, even without its lists.');
}
