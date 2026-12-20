/** The transitions of the local workflow runner, which are those of the state machine (`ARCHITECTURE.md` §10.1). */
import { describe, expect, test } from 'vitest';
import { createBackgroundWork, runOptimizationWorkflow } from '../../src/local/localWorkflow.js';

const INPUT = { eventId: 'evt_1', jobId: 'job_1' };

/** Tasks with fixed answers. `calls` has every call with its input, `delays` every waiting time. */
function scripted(answers) {
  const calls = [];
  const delays = [];
  const names = ['loadAndCheckFeasibility', 'optimizeAndStagePlan', 'verifyStagedPlan', 'finalizeJob', 'markJobFailed'];
  const tasks = Object.fromEntries(
    names.map((name) => [
      name,
      async (input) => {
        calls.push([name, input]);
        const answer = answers[name];
        return typeof answer === 'function' ? answer(calls.filter(([called]) => called === name).length) : answer;
      },
    ]),
  );
  return { calls, delays, names: () => calls.map(([name]) => name), run: () => runOptimizationWorkflow(tasks, INPUT, { sleep: async (ms) => void delays.push(ms) }) };
}

const named = (name) => Object.assign(new Error('Broken'), { name });
const failing = (name, times = Infinity, answer = {}) => (call) => {
  if (call <= times) throw named(name);
  return answer;
};

const CHECK = { check: 'FEASIBLE', inputDataVersion: 3 };
const SOLVE = { solve: 'STAGED', planId: 'pln_1', assignmentCount: 400 };

describe('the workflow', () => {
  test('a successful run visits every task, and each one sees the results before it', async () => {
    const workflow = scripted({ loadAndCheckFeasibility: CHECK, optimizeAndStagePlan: SOLVE, verifyStagedPlan: { verify: 'VERIFIED' }, finalizeJob: { status: 'SUCCEEDED' } });
    expect(await workflow.run()).toEqual({ status: 'SUCCEEDED' });
    expect(workflow.calls).toEqual([
      ['loadAndCheckFeasibility', INPUT],
      ['optimizeAndStagePlan', { ...INPUT, ...CHECK }],
      ['verifyStagedPlan', { ...INPUT, ...CHECK, ...SOLVE }],
      ['finalizeJob', { ...INPUT, ...CHECK, ...SOLVE, verify: 'VERIFIED' }],
    ]);
  });

  test.each([
    ['INFEASIBLE', { loadAndCheckFeasibility: { check: 'INFEASIBLE' } }, ['loadAndCheckFeasibility', 'finalizeJob']],
    ['INVALID_INPUT', { loadAndCheckFeasibility: { check: 'INVALID_INPUT' } }, ['loadAndCheckFeasibility', 'finalizeJob']],
    ['NO_SOLUTION_FOUND', { loadAndCheckFeasibility: CHECK, optimizeAndStagePlan: { solve: 'NO_SOLUTION_FOUND' } }, ['loadAndCheckFeasibility', 'optimizeAndStagePlan', 'finalizeJob']],
    ['FAILED', { loadAndCheckFeasibility: CHECK, optimizeAndStagePlan: SOLVE, verifyStagedPlan: { verify: 'INVALID' } }, ['loadAndCheckFeasibility', 'optimizeAndStagePlan', 'verifyStagedPlan', 'finalizeJob']],
  ])('%s skips the tasks that have nothing to do', async (status, answers, names) => {
    const workflow = scripted({ ...answers, finalizeJob: { status } });
    expect(await workflow.run()).toEqual({ status });
    expect(workflow.names()).toEqual(names);
  });

  test('a task with a partial write is repeated after 2 and 4 seconds, with the same input', async () => {
    const workflow = scripted({ loadAndCheckFeasibility: CHECK, optimizeAndStagePlan: failing('PartialWriteError', 2, SOLVE), verifyStagedPlan: { verify: 'VERIFIED' }, finalizeJob: { status: 'SUCCEEDED' } });
    expect(await workflow.run()).toEqual({ status: 'SUCCEEDED' });
    expect(workflow.delays).toEqual([2000, 4000]);
    const attempts = workflow.calls.filter(([name]) => name === 'optimizeAndStagePlan').map(([, input]) => input);
    expect(attempts).toEqual(Array(3).fill({ ...INPUT, ...CHECK }));
  });

  test.each([
    ['the third partial write', 'PartialWriteError', 3],
    ['any other error', 'TypeError', 1],
  ])('%s ends the job as failed, with the name of the error', async (_label, name, attempts) => {
    const workflow = scripted({ loadAndCheckFeasibility: CHECK, optimizeAndStagePlan: failing(name), markJobFailed: { status: 'FAILED' } });
    expect(await workflow.run()).toEqual({ status: 'FAILED' });
    expect(workflow.names()).toEqual(['loadAndCheckFeasibility', ...Array(attempts).fill('optimizeAndStagePlan'), 'markJobFailed']);
    expect(workflow.calls.at(-1)[1]).toEqual({ ...INPUT, error: { Error: name } });
  });

  test('inputs and results are JSON, so nothing that is not JSON gets through', async () => {
    const workflow = scripted({ loadAndCheckFeasibility: { check: 'INFEASIBLE', at: new Date(0), gone: undefined }, finalizeJob: { status: 'INFEASIBLE' } });
    await workflow.run();
    expect(workflow.calls[1][1]).toStrictEqual({ ...INPUT, check: 'INFEASIBLE', at: '1970-01-01T00:00:00.000Z' });
  });
});

describe('background work', () => {
  test('starts after the caller has gone on, and "idle" waits also for work that other work has started', async () => {
    const steps = [];
    const background = createBackgroundWork({ logger: { error: () => steps.push('error') } });
    background.start(async () => {
      steps.push('first');
      background.start(async () => steps.push('second'), {});
    }, {});
    steps.push('caller');
    await background.idle();
    expect(steps).toEqual(['caller', 'first', 'second']);
  });

  test('a failure is logged and does not become an unhandled rejection', async () => {
    const errors = [];
    const background = createBackgroundWork({ logger: { error: (message, fields) => errors.push([message, fields]) } });
    background.start(() => Promise.reject(new TypeError('Broken')), { jobId: 'job_1' });
    await background.idle();
    expect(errors).toEqual([['Background work failed.', { jobId: 'job_1', errorName: 'TypeError', errorMessage: 'Broken', stack: expect.any(String) }]]);
  });
});
