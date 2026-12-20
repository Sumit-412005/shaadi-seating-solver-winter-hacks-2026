import jsonata from 'jsonata';

/*
 * Runs a Step Functions state machine in this process, written from the documentation of the Amazon States
 * Language. **It is not Step Functions.** It knows only what our definition uses (JSONata, Lambda tasks,
 * Choice, Fail, Retry, Catch), and everything else is an error.
 */

const KNOWN_FIELDS = {
  Task: ['Type', 'Comment', 'Resource', 'Arguments', 'Output', 'TimeoutSeconds', 'Retry', 'Catch', 'Next', 'End'],
  Choice: ['Type', 'Comment', 'Choices', 'Default'],
  Fail: ['Type', 'Comment', 'Error', 'Cause'],
};

/** Evaluate `{% … %}` strings anywhere in a value. An expression without a result is an error, as in AWS. */
async function evaluate(value, states) {
  if (Array.isArray(value)) return Promise.all(value.map((item) => evaluate(item, states)));
  if (value && typeof value === 'object') return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([key, child]) => [key, await evaluate(child, states)])));
  const expression = typeof value === 'string' && /^\{%([\s\S]*)%\}$/.exec(value)?.[1];
  if (!expression) return value;
  const result = await jsonata(expression).evaluate({}, { states });
  if (result === undefined) throw Object.assign(new Error(`No result: ${expression}`), { name: 'States.QueryEvaluationError' });
  return JSON.parse(JSON.stringify(result));
}

/** `States.ALL` matches every error, the other names only themselves. */
const matches = ({ ErrorEquals }, name) => ErrorEquals.includes('States.ALL') || ErrorEquals.includes(name);

/**
 * @param {object} definition
 * @param {{ [functionArn: string]: (input: any) => Promise<any> }} functions
 * @param {any} input
 * @returns {Promise<{ status: 'SUCCEEDED'|'FAILED', output?: any, error?: string, visited: string[], delays: number[], payloads: any[] }>}
 *   `delays`: seconds before each retry, at most. `payloads`: everything that went through the workflow.
 */
export async function runStateMachine(definition, functions, input) {
  if (definition.QueryLanguage !== 'JSONata') throw new Error('Only JSONata is supported.');
  const visited = [];
  const delays = [];
  const payloads = [input];
  let current = structuredClone(input);
  let name = definition.StartAt;

  async function runTask(state) {
    if (state.Resource !== 'arn:aws:states:::lambda:invoke') throw new Error(`Unknown resource: ${state.Resource}`);
    const used = new Map();
    for (;;) {
      try {
        const { FunctionName, Payload } = await evaluate(state.Arguments, { input: current });
        if (!functions[FunctionName]) throw new Error(`Unknown function: ${FunctionName}`);
        const result = JSON.parse(JSON.stringify(await functions[FunctionName](structuredClone(Payload))));
        return { end: state.End, next: state.Next, output: await evaluate(state.Output, { input: current, result: { Payload: result, StatusCode: 200 } }) };
      } catch (error) {
        const errorOutput = { Error: error.name, Cause: JSON.stringify({ errorType: error.name, errorMessage: error.message }) };
        const retrier = (state.Retry ?? []).find((r) => matches(r, error.name));
        const count = used.get(retrier) ?? 0;
        if (retrier && count < retrier.MaxAttempts) {
          used.set(retrier, count + 1);
          delays.push(retrier.IntervalSeconds * retrier.BackoffRate ** count);
          continue;
        }
        const catcher = (state.Catch ?? []).find((c) => matches(c, error.name));
        if (!catcher) return { failed: error.name };
        return { next: catcher.Next, output: await evaluate(catcher.Output, { input: current, errorOutput }) };
      }
    }
  }

  for (;;) {
    const state = definition.States[name];
    if (!state) throw new Error(`Unknown state: ${name}`);
    const unknown = Object.keys(state).filter((field) => !KNOWN_FIELDS[state.Type]?.includes(field));
    if (unknown.length > 0) throw new Error(`Unknown fields in ${name}: ${unknown.join(', ')}`);
    visited.push(name);
    if (state.Type === 'Fail') return { status: 'FAILED', error: await evaluate(state.Error, { input: current }), visited, delays, payloads };
    if (state.Type === 'Choice') {
      name = state.Default;
      for (const choice of state.Choices) {
        if ((await evaluate(choice.Condition, { input: current })) === true) {
          name = choice.Next;
          break;
        }
      }
      continue;
    }
    const { end, next, output, failed } = await runTask(state);
    if (failed) return { status: 'FAILED', error: failed, visited, delays, payloads };
    current = output;
    payloads.push(output);
    if (end) return { status: 'SUCCEEDED', output, visited, delays, payloads };
    name = next;
  }
}
