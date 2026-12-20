import { ConflictError, NotFoundError } from '@shaadi/domain';
import { describe, expect, test, vi } from 'vitest';
import { MAX_TRANSACTION_ACTIONS, createInMemoryTable } from '../../src/index.js';
import { ConditionFailedError, WriteContentionError, itemExists } from '../../src/table/actions.js';
import { EventChangedError, assertTransaction, commit, retryOnEventChange } from '../../src/transactions.js';

const puts = (count) => Array.from({ length: count }, (_, i) => ({ kind: 'put', item: { PK: 'P', SK: String(i) } }));
const checkThat = (SK, error) => ({ kind: 'check', key: { PK: 'P', SK }, condition: itemExists(), onConditionFailed: () => error });

describe('assertTransaction', () => {
  test('accepts 1 to 100 actions on different items', () => {
    expect(MAX_TRANSACTION_ACTIONS).toBe(100);
    expect(() => assertTransaction(puts(1))).not.toThrow();
    expect(() => assertTransaction(puts(100))).not.toThrow();
    expect(() => assertTransaction(puts(101))).toThrow(/at most 100/);
    expect(() => assertTransaction([])).toThrow(/at least one/);
  });

  test('refuses two actions on one item, whatever their kinds', () => {
    expect(() => assertTransaction([...puts(3), { kind: 'check', key: { PK: 'P', SK: '1' }, condition: itemExists() }])).toThrow(/same item twice/);
  });

  test('is applied before anything is written, by the in-memory table as well', async () => {
    const table = createInMemoryTable();
    await expect(commit(table, puts(101))).rejects.toThrow(/at most 100/);
    await expect(table.transact(puts(101))).rejects.toThrow(/at most 100/);
    expect(table.size()).toBe(0);
  });
});

describe('commit', () => {
  const missing = new NotFoundError('gone');
  const changed = new ConflictError('changed');

  test('the first failed action decides about the error', async () => {
    const table = createInMemoryTable();
    await expect(commit(table, [...puts(1), checkThat('a', missing), checkThat('b', changed)])).rejects.toBe(missing);
    await expect(commit(table, [...puts(1), checkThat('b', changed), checkThat('a', missing)])).rejects.toBe(changed);
    expect(table.size()).toBe(0);
  });

  test('explain sees every failed action and can replace their errors', async () => {
    const actions = [...puts(1), checkThat('a', missing), checkThat('b', changed)];
    const explain = vi.fn(async () => undefined);
    await expect(commit(createInMemoryTable(), actions, { explain })).rejects.toBe(missing);
    expect(explain).toHaveBeenCalledWith([actions[1], actions[2]]);
    const both = new ConflictError('both');
    await expect(commit(createInMemoryTable(), actions, { explain: () => both })).rejects.toBe(both);
  });

  test('a failed condition without a domain error is not hidden', async () => {
    await expect(commit(createInMemoryTable(), [...puts(1), { ...checkThat('a'), onConditionFailed: undefined }])).rejects.toBeInstanceOf(ConditionFailedError);
  });

  test('contention becomes a conflict the client can retry, other errors stay what they are', async () => {
    const failing = (error) => ({ transact: async () => Promise.reject(error) });
    await expect(commit(failing(new WriteContentionError()), puts(2))).rejects.toMatchObject({ code: 'VERSION_CONFLICT', statusCode: 409 });
    const down = new Error('connection lost');
    await expect(commit(failing(down), puts(2))).rejects.toBe(down);
  });
});

describe('retryOnEventChange', () => {
  test('repeats the operation only when the event has changed, and not for ever', async () => {
    const sometimes = vi.fn().mockRejectedValueOnce(new EventChangedError()).mockRejectedValueOnce(new EventChangedError()).mockResolvedValue('done');
    expect(await retryOnEventChange(sometimes)).toBe('done');
    expect(sometimes).toHaveBeenCalledTimes(3);

    const always = vi.fn(async () => Promise.reject(new EventChangedError()));
    await expect(retryOnEventChange(always)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    expect(always).toHaveBeenCalledTimes(4);

    const broken = vi.fn(async () => Promise.reject(new NotFoundError('gone')));
    await expect(retryOnEventChange(broken)).rejects.toBeInstanceOf(NotFoundError);
    expect(broken).toHaveBeenCalledTimes(1);
  });
});
