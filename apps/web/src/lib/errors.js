/**
 * Reasons that the backend gives in `details`, as sentences. Violations and input errors both have a `message`.
 * @param {any} error
 * @param {number} [limit]
 * @returns {string[]}
 */
export function reasonsOf(error, limit = 5) {
  const list = Array.isArray(error?.details) ? error.details : error?.details ? [error.details] : [];
  const reasons = [...new Set(list.map((entry) => entry?.message).filter((text) => text && text !== error.message))];
  return reasons.length > limit ? [...reasons.slice(0, limit), `… and ${reasons.length - limit} more.`] : reasons;
}

/** Whether the data on the screen is older than the data of the backend. */
export const isOutdated = (error) => error?.status === 409 && error.code === 'VERSION_CONFLICT';
