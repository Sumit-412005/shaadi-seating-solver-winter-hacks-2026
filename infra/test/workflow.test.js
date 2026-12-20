/** The definition of the state machine, run step by step and compared with the local workflow runner. */
import { describe, expect, test } from 'vitest';
import { runOptimizationWorkflow } from '../../packages/backend/src/local/localWorkflow.js';
import { definition, functionByArn, runWorkflow } from './helpers/workflow.js';

const INPUT = { eventId: 'evt_1', jobId: 'job_1' };
const CHECK = { check: 'FEASIBLE', inputDataVersion: 3 };
const SOLVE = { solve: 'STAGED', planId: 'pln_1', assignmentCount: 400 };
const GOOD = { loadAndCheckFeasibility: CHECK, optimizeAndStagePlan: SOLVE, verifyStagedPlan: { verify: 'VERIFIED' }, finalizeJob: { status: 'SUCCEEDED' }, markJobFailed: { status: 'FAILED' } };
const REGULAR_TASKS = ['loadAndCheckFeasibility', 'optimizeAndStagePlan', 'verifyStagedPlan', 'finalizeJob'];

const failing = (name, times = Infinity, answer = {}) => (call) => {
  if (call <= times) throw Object.assign(new Error('Broken: guest Asha'), { name });
  return answer;
};

/** Tasks with fixed answers, and a list of their calls. */
function scripted(changes) {
  const answers = { ...GOOD, ...changes };
  const calls = [];
  const tasks = Object.fromEntries(
    Object.keys(GOOD).map((name) => [
      name,
      async (input) => {
        calls.push([name, input]);
        const answer = answers[name];
        return typeof answer === 'function' ? answer(calls.filter(([called]) => called === name).length) : answer;
      },
    ]),
  );
  return { calls, tasks };
}

describe('the state machine does what the local runner does', () => {
  test.each([
    ['success', {}, 'SUCCEEDED'],
    ['INFEASIBLE', { loadAndCheckFeasibility: { check: 'INFEASIBLE' }, finalizeJob: { status: 'INFEASIBLE' } }, 'INFEASIBLE'],
    ['INVALID_INPUT', { loadAndCheckFeasibility: { check: 'INVALID_INPUT' }, finalizeJob: { status: 'INVALID_INPUT' } }, 'INVALID_INPUT'],
    ['NO_SOLUTION_FOUND', { optimizeAndStagePlan: { solve: 'NO_SOLUTION_FOUND' }, finalizeJob: { status: 'NO_SOLUTION_FOUND' } }, 'NO_SOLUTION_FOUND'],
    ['a plan that fails its verification', { verifyStagedPlan: { verify: 'INVALID' }, finalizeJob: { status: 'FAILED' } }, 'FAILED'],
    ['one partial write', { optimizeAndStagePlan: failing('PartialWriteError', 1, SOLVE) }, 'SUCCEEDED'],
    ['two partial writes', { optimizeAndStagePlan: failing('PartialWriteError', 2, SOLVE) }, 'SUCCEEDED'],
    ['three partial writes', { optimizeAndStagePlan: failing('PartialWriteError') }, 'FAILED'],
    ...REGULAR_TASKS.map((name) => [`an error in ${name}`, { [name]: failing('TypeError') }, 'FAILED']),
  ])('%s', async (_, changes, status) => {
    const local = scripted(changes);
    const localDelays = [];
    expect((await runOptimizationWorkflow(local.tasks, INPUT, { sleep: async (ms) => void localDelays.push(ms / 1000) })).status).toBe(status);

    const deployed = scripted(changes);
    const result = await runWorkflow(deployed.tasks, INPUT);
    expect(deployed.calls).toEqual(local.calls);
    expect(result.delays).toEqual(localDelays);
    // An execution only fails if a task broke. A job that ends without a plan is a regular result.
    const [lastTask, lastInput] = local.calls.at(-1);
    if (lastTask === 'markJobFailed') expect(result).toMatchObject({ status: 'FAILED', error: lastInput.error.Error });
    else expect(result).toMatchObject({ status: 'SUCCEEDED', output: { status } });
  });
});

describe('the state machine', () => {
  test.each(REGULAR_TASKS)('repeats %s after a problem of Lambda itself', async (name) => {
    const { calls, tasks } = scripted({ [name]: failing('Lambda.TooManyRequestsException', 3, GOOD[name]) });
    expect(await runWorkflow(tasks, INPUT)).toMatchObject({ status: 'SUCCEEDED', delays: [2, 4, 8] });
    expect(calls.filter(([called]) => called === name)).toHaveLength(4);
  });

  test('tries hard to mark a broken job, because nothing else would end it', async () => {
    const { calls, tasks } = scripted({ finalizeJob: failing('TypeError'), markJobFailed: failing('TypeError', 4, { status: 'FAILED' }) });
    expect(await runWorkflow(tasks, INPUT)).toMatchObject({ status: 'FAILED', error: 'TypeError', delays: [2, 4, 8, 16] });
    expect(calls.filter(([name]) => name === 'markJobFailed')).toHaveLength(5);
  });

  test.each(['Sandbox.Timedout', 'States.Timeout'])('%s reaches the job as a timeout', async (name) => {
    const { calls, tasks } = scripted({ optimizeAndStagePlan: failing(name) });
    await runWorkflow(tasks, INPUT);
    expect(calls.at(-1)).toEqual(['markJobFailed', { ...INPUT, error: { Error: 'States.Timeout' } }]);
  });

  test('keeps error messages, which could quote guest data, out of its payloads', async () => {
    const { payloads } = await runWorkflow(scripted({ verifyStagedPlan: failing('TypeError') }).tasks, INPUT);
    expect(JSON.stringify(payloads)).toContain('TypeError');
    expect(JSON.stringify(payloads)).not.toContain('Asha');
  });

  test('every task waits a little longer than its function may run, and every failure leads to MarkJobFailed', () => {
    const tasks = Object.entries(definition.States).filter(([, state]) => state.Type === 'Task');
    expect(tasks).toHaveLength(5);
    for (const [name, state] of tasks) {
      expect(state.TimeoutSeconds, name).toBe(functionByArn[state.Arguments.FunctionName].Timeout + 15);
      if (name !== 'MarkJobFailed') expect(state.Catch, name).toEqual([expect.objectContaining({ ErrorEquals: ['States.ALL'], Next: 'MarkJobFailed' })]);
    }
    // A time limit of the whole execution would end it without MarkJobFailed.
    expect(definition).not.toHaveProperty('TimeoutSeconds');
  });
});
