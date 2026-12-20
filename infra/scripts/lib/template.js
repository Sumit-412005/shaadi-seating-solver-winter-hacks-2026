/**
 * Reads the CloudFormation templates of this folder, for the policy check and the tests.
 *
 * `render` replaces references by the names that CloudFormation would insert. The account ID is a
 * placeholder, so nothing here needs or shows the real one.
 */
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

export const ACCOUNT = '123456789012';
export const REGION = 'ap-south-1';

const FUNCTIONS = ['Sub', 'If', 'Equals', 'Not', 'And', 'Or', 'Join', 'Select', 'Split', 'ImportValue', 'FindInMap'];
/** The short forms `!Ref` and `!GetAtt` are tags that only CloudFormation knows; this is their long form. */
const customTags = [
  { tag: '!Ref', resolve: (value) => value, wrap: (value) => ({ Ref: value }) },
  { tag: '!GetAtt', wrap: (value) => ({ 'Fn::GetAtt': value.split('.') }) },
  ...FUNCTIONS.map((name) => ({ tag: `!${name}`, wrap: (value) => ({ [`Fn::${name}`]: value }) })),
].flatMap(({ tag, wrap }) => [
  { tag, resolve: (value) => wrap(value) },
  { tag, collection: 'seq', resolve: (node) => wrap(node.toJSON()) },
]);

/** @param {URL|string} file */
export const readTemplate = (file) => parse(readFileSync(file, 'utf8'), { customTags, merge: true });

const ARNS = {
  'AWS::DynamoDB::Table': ({ TableName }) => `arn:aws:dynamodb:${REGION}:${ACCOUNT}:table/${TableName}`,
  'AWS::Serverless::Function': ({ FunctionName }) => `arn:aws:lambda:${REGION}:${ACCOUNT}:function:${FunctionName}`,
  'AWS::Serverless::StateMachine': ({ Name }) => `arn:aws:states:${REGION}:${ACCOUNT}:stateMachine:${Name}`,
  'AWS::IAM::ManagedPolicy': ({ ManagedPolicyName }) => `arn:aws:iam::${ACCOUNT}:policy/${ManagedPolicyName}`,
  // AWS makes up the ID of an app. The branch has no other properties that `render` knows, and this project has only one.
  'AWS::Amplify::App': () => `arn:aws:amplify:${REGION}:${ACCOUNT}:apps/d1example`,
  'AWS::Amplify::Branch': () => `arn:aws:amplify:${REGION}:${ACCOUNT}:apps/d1example/branches/main`,
  // With `:*`, as the attribute `Arn` of a log group has it.
  'AWS::Logs::LogGroup': ({ LogGroupName }) => `arn:aws:logs:${REGION}:${ACCOUNT}:log-group:${LogGroupName}:*`,
};
/** Resources whose `Ref` is not their ARN. */
const REF_IS_NAME = { 'AWS::DynamoDB::Table': 'TableName', 'AWS::Serverless::Function': 'FunctionName', 'AWS::Logs::LogGroup': 'LogGroupName' };

/**
 * The value with all references resolved. Values that only AWS knows, such as the ID of an API, become `<Name>`.
 *
 * @param {any} value  A part of the template.
 * @param {any} template
 */
export function render(value, template) {
  const pseudo = { 'AWS::AccountId': ACCOUNT, 'AWS::Region': REGION, 'AWS::Partition': 'aws', 'AWS::URLSuffix': 'amazonaws.com' };
  const properties = (name) => walk(template.Resources[name].Properties.TableName ? { TableName: template.Resources[name].Properties.TableName } : pick(template.Resources[name].Properties));
  const pick = (all) => Object.fromEntries(Object.entries(all).filter(([key]) => ['FunctionName', 'Name', 'ManagedPolicyName', 'LogGroupName'].includes(key)));
  const arn = (name) => {
    const { Type } = template.Resources[name];
    return ARNS[Type] ? ARNS[Type](properties(name)) : `<${name}.Arn>`;
  };
  const reference = (name) => {
    if (name in pseudo) return pseudo[name];
    if (template.Parameters && name in template.Parameters) return template.Parameters[name].Default;
    const type = template.Resources[name]?.Type;
    if (!type) throw new Error(`Unknown reference: ${name}`);
    if (REF_IS_NAME[type]) return properties(name)[REF_IS_NAME[type]];
    return ARNS[type] ? arn(name) : `<${name}>`;
  };
  const walk = (node) => {
    if (Array.isArray(node)) return node.map(walk);
    if (node === null || typeof node !== 'object') return node;
    if ('Ref' in node) return reference(node.Ref);
    if ('Fn::GetAtt' in node) return node['Fn::GetAtt'][1] === 'Arn' ? arn(node['Fn::GetAtt'][0]) : `<${node['Fn::GetAtt'].join('.')}>`;
    if ('Fn::Sub' in node) return node['Fn::Sub'].replace(/\$\{([^}]+)\}/g, (_, name) => (name.endsWith('.Arn') ? arn(name.slice(0, -4)) : reference(name)));
    return Object.fromEntries(Object.entries(node).map(([key, child]) => [key, walk(child)]));
  };
  return walk(value);
}

/**
 * Every IAM policy of a template, rendered.
 * @param {any} template
 * @returns {{ name: string, type: 'IDENTITY_POLICY'|'RESOURCE_POLICY', document: any }[]}
 */
export function policiesOf(template) {
  return Object.entries(template.Resources).flatMap(([name, { Type, Properties }]) => {
    if (Type === 'AWS::IAM::ManagedPolicy') return [{ name, type: 'IDENTITY_POLICY', document: render(Properties.PolicyDocument, template) }];
    if (Type !== 'AWS::IAM::Role') return [];
    return [
      { name: `${name} (trust)`, type: 'RESOURCE_POLICY', document: render(Properties.AssumeRolePolicyDocument, template) },
      ...(Properties.Policies ?? []).map(({ PolicyName, PolicyDocument }) => ({ name: `${name}/${PolicyName}`, type: 'IDENTITY_POLICY', document: render(PolicyDocument, template) })),
    ];
  });
}
