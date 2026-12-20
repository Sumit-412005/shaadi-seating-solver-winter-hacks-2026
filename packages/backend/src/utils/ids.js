import { generateId } from '@shaadi/domain';

/** The 80 random bits of a ULID, counted up by one. */
function increment(bytes) {
  const next = Uint8Array.from(bytes);
  for (let i = next.length - 1; i >= 0; i--) {
    next[i] = (next[i] + 1) & 0xff;
    if (next[i] !== 0) break;
  }
  return next;
}

/**
 * Create a generator of new entity IDs. Its IDs sort in the order in which they were made, even within one
 * millisecond, so the history entries of one operation keep their order.
 *
 * @param {{ clock?: () => number, randomBytes?: () => Uint8Array }} [options]
 * @returns {(prefix: string) => string}
 */
export function createIdGenerator({ clock = Date.now, randomBytes = () => globalThis.crypto.getRandomValues(new Uint8Array(10)) } = {}) {
  let lastMs = -1;
  let lastBytes = null;
  return (prefix) => {
    const ms = clock();
    if (ms > lastMs) {
      lastMs = ms;
      lastBytes = randomBytes();
      lastBytes[0] &= 0x7f; // Leaves room to count up without an overflow.
    } else {
      lastBytes = increment(lastBytes);
    }
    return generateId(prefix, { timestampMs: lastMs, randomBytes: lastBytes });
  };
}
