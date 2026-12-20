import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { MAX_BATCH_REQUESTS, PartialWriteError, writeInBatches } from '../../src/index.js';

const requests = (count) => Array.from({ length: count }, (_, i) => ({ put: { PK: 'P', SK: String(i).padStart(3, '0') } }));
const sortKeys = (list) => list.map((entry) => (entry.put ?? entry.delete ?? entry).SK);

/** A table whose `batchWrite` answers according to `respond(requests, callNumber)`. */
function scriptedTable(respond) {
  const calls = [];
  return {
    calls,
    async batchWrite(chunk) {
      calls.push(sortKeys(chunk));
      return respond(chunk, calls.length);
    },
  };
}
const processed = { unprocessed: [] };

describe('batch writer', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** Runs to the end without really waiting. */
  const run = async (table, list, options) => {
    const result = writeInBatches(table, list, options);
    await vi.runAllTimersAsync();
    return result;
  };

  test.each([0, 1, 25, 26, 440])('writes %i requests in chunks of at most 25, in order', async (count) => {
    const table = scriptedTable(() => processed);
    expect(await run(table, requests(count))).toEqual({ written: count, failedKeys: [], errors: [] });
    expect(table.calls.every((chunk) => chunk.length <= MAX_BATCH_REQUESTS)).toBe(true);
    expect(table.calls).toHaveLength(Math.ceil(count / MAX_BATCH_REQUESTS));
    expect(table.calls.flat()).toEqual(sortKeys(requests(count)));
  });

  test('sends again only what was not processed, and waits longer each time', async () => {
    const table = scriptedTable((chunk, call) => ({ unprocessed: call <= 3 ? chunk.slice(0, -1) : [] }));
    const waits = [];
    const result = await run(table, requests(6), { random: () => 1, sleep: async (ms) => waits.push(ms) });
    expect(table.calls).toEqual([['000', '001', '002', '003', '004', '005'], ['000', '001', '002', '003', '004'], ['000', '001', '002', '003'], ['000', '001', '002']]);
    expect(waits).toEqual([50, 100, 200]);
    expect(result).toEqual({ written: 6, failedKeys: [], errors: [] });
  });

  test('gives up after 8 attempts and names what is missing; the other chunks are written', async () => {
    const table = scriptedTable((chunk) => ({ unprocessed: chunk.filter((request) => request.put.SK === '007') }));
    const waits = [];
    const result = await run(table, requests(30), { random: () => 1, sleep: async (ms) => waits.push(ms) });
    expect(table.calls).toHaveLength(8 + 1);
    expect(waits).toEqual([50, 100, 200, 400, 800, 1600, 2000]);
    expect(result).toEqual({ written: 29, failedKeys: [{ PK: 'P', SK: '007' }], errors: [] });
  });

  test('the waiting time is random between zero and the limit (full jitter)', async () => {
    const waits = [];
    let n = 0;
    await run(scriptedTable((chunk, call) => ({ unprocessed: call <= 3 ? chunk : [] })), requests(1), { random: () => [0, 0.5, 0.25][n++], sleep: async (ms) => waits.push(ms) });
    expect(waits).toEqual([0, 50, 50]);
  });

  test('really waits by default', async () => {
    const table = scriptedTable((chunk, call) => ({ unprocessed: call === 1 ? chunk : [] }));
    const result = writeInBatches(table, requests(1), { random: () => 1 });
    await vi.advanceTimersByTimeAsync(49);
    expect(table.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(table.calls).toHaveLength(2);
    expect((await result).written).toBe(1);
  });

  test('a chunk that fails with an error is reported, without hiding what else was written', async () => {
    const down = new Error('connection lost');
    const table = scriptedTable((_, call) => {
      if (call === 2) throw down;
      return processed;
    });
    const result = await run(table, requests(60));
    expect(result.written).toBe(35);
    expect(sortKeys(result.failedKeys)).toEqual(sortKeys(requests(60)).slice(25, 50));
    expect(result.errors).toEqual([down]);
  });

  test('refuses the same key twice before writing anything, also as put and delete', async () => {
    const table = scriptedTable(() => processed);
    await expect(writeInBatches(table, [...requests(30), { delete: { PK: 'P', SK: '002' } }])).rejects.toMatchObject({ code: 'INTERNAL_INVARIANT_ERROR' });
    expect(table.calls).toEqual([]);
  });

  test('PartialWriteError says how much is missing and keeps the cause', () => {
    const cause = new Error('connection lost');
    const error = new PartialWriteError('Plan assignments', { written: 5, failedKeys: [{ PK: 'P', SK: '1' }], errors: [cause] });
    expect(error).toMatchObject({ name: 'PartialWriteError', message: 'Plan assignments: 1 of 6 items were not written.', written: 5, cause });
  });
});
