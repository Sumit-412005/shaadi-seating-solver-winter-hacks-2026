import { readFileSync } from 'node:fs';
import { readTemplate, render } from '../../scripts/lib/template.js';
import { runStateMachine } from './stateMachine.js';

export const template = readTemplate(new URL('../../template.yaml', import.meta.url));

const { DefinitionUri, DefinitionSubstitutions } = template.Resources.OptimizationWorkflow.Properties;
const arns = render(DefinitionSubstitutions, template);

/** The definition as SAM deploys it, with the ARNs of the functions. */
export const definition = JSON.parse(
  readFileSync(new URL(`../../${DefinitionUri}`, import.meta.url), 'utf8').replace(/\$\{(\w+)\}/g, (_, name) => {
    if (!arns[name]) throw new Error(`The template has no value for ${name}.`);
    return arns[name];
  }),
);

/** Function ARN → the function in the template. */
export const functionByArn = Object.fromEntries(Object.entries(DefinitionSubstitutions).map(([name, value]) => [arns[name], template.Resources[value['Fn::GetAtt'][0]].Properties]));

/** Run the deployed definition with these implementations of the five tasks. */
export const runWorkflow = (tasks, input) =>
  runStateMachine(definition, Object.fromEntries(Object.entries(functionByArn).map(([arn, { Handler }]) => [arn, (payload) => tasks[Handler.split('.')[1]](payload)])), input);
