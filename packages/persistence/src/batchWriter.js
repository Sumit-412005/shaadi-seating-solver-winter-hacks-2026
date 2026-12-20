import { InternalInvariantError } from '@shaadi/domain';

/** Verified `BatchWriteItem` limit (`ARCHITECTURE.md` §5.6). */
export const MAX_BATCH_REQUESTS = 25;

/** Retry policy for unprocessed requests: exponential backoff with full jitter. */
export const BATCH_RETRY = Object.freeze({ maxAttempts: 8, baseDelayMs: 50, maxDelayMs: 2000 });

/** @param {import('./table/actions.js').BatchRequest} request */
const requestKey = (request) => {
  const { PK, SK } = request.put ?? request.delete;
  return { PK, SK };
};

/**
 * Write puts and deletes in chunks of at most 25 (`ARCHITECTURE.md` §5.6). A batch is **not atomic**:
 * individual requests may fail while others succeed, so the result always lists what was not written and
 * the caller decides what that means. There are no conditions either, so use it only where overwriting is
 * safe.
 *
 * Only unprocessed requests are sent again. A chunk that raises an error (after the SDK's own retries) is
 * reported as failed and the remaining chunks are still tried.
 *
 * @param {import('./table/actions.js').TableGateway} table
 * @param {Array<import('./table/actions.js').BatchRequest>} requests
 * @param {{ maxAttempts?: number, baseDelayMs?: number, maxDelayMs?: number, random?: () => number, sleep?: (ms: number) => Promise<void> }} [options]
 * @returns {Promise<{ written: number, failedKeys: Array<import('./keys.js').TableKey>, errors: Array<Error> }>}
 */
export async function writeInBatches(table, requests, options = {}) {
  const { maxAttempts, baseDelayMs, maxDelayMs } = { ...BATCH_RETRY, ...options };
  const random = options.random ?? Math.random;
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  const seen = new Set();
  for (const request of requests) {
    const { PK, SK } = requestKey(request);
    const id = `${PK} ${SK}`;
    if (seen.has(id)) throw new InternalInvariantError('A batch cannot contain the same key twice.', { PK, SK });
    seen.add(id);
  }

  const failedKeys = [];
  const errors = [];
  for (let start = 0; start < requests.length; start += MAX_BATCH_REQUESTS) {
    let pending = requests.slice(start, start + MAX_BATCH_REQUESTS);
    for (let attempt = 1; pending.length > 0; attempt++) {
      try {
        pending = (await table.batchWrite(pending)).unprocessed;
      } catch (error) {
        errors.push(error);
        break;
      }
      if (pending.length === 0 || attempt >= maxAttempts) break;
      await sleep(random() * Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1)));
    }
    failedKeys.push(...pending.map(requestKey));
  }
  return { written: requests.length - failedKeys.length, failedKeys, errors };
}

/**
 * Some items of a batch were not written. The operation that needs all of them has to be repeated, which
 * is safe because its keys are deterministic. Step Functions matches the error by this name (§11.3).
 */
export class PartialWriteError extends Error {
  /**
   * @param {string} what
   * @param {{ written: number, failedKeys: Array<object>, errors: Array<Error> }} result
   */
  constructor(what, { written, failedKeys, errors }) {
    super(`${what}: ${failedKeys.length} of ${written + failedKeys.length} items were not written.`, { cause: errors[0] });
    this.name = 'PartialWriteError';
    this.written = written;
    this.failedKeys = failedKeys;
  }
}
