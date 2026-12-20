/**
 * Decides like IAM whether a request is allowed, for the parts of the policy language that this project uses.
 * It knows no resource policies. An element that it does not know is an error, not a "no".
 */
import { policiesOf, readTemplate, render } from '../../scripts/lib/template.js';
import { template } from './workflow.js';

export const bootstrap = readTemplate(new URL('../../bootstrap/deployer.yaml', import.meta.url));

const matches = (pattern, text) => new RegExp(`^${pattern.split('*').map(RegExp.escape).join('.*')}$`, 's').test(text);
const anyMatches = (patterns, text) => [patterns].flat().some((pattern) => matches(pattern, text));

function applies({ Action, Resource, Condition = {} }, { action, resource, context = {} }) {
  const { StringEquals = {}, ...unknown } = Condition;
  if (Object.keys(unknown).length > 0) throw new Error(`Unknown condition: ${Object.keys(unknown)}`);
  return anyMatches(Action, action) && anyMatches(Resource, resource) && Object.entries(StringEquals).every(([key, values]) => [values].flat().includes(context[key]));
}

/** @param {any[]} documents  All policies of one kind. @param {{ action: string, resource: string, context?: Record<string, string> }} request */
function decide(documents, request) {
  const effects = documents.flatMap((document) => document.Statement).filter((statement) => applies(statement, request)).map((statement) => statement.Effect);
  return effects.includes('Allow') && !effects.includes('Deny');
}

const bootstrapPolicies = policiesOf(bootstrap);
const boundary = bootstrapPolicies.find(({ name }) => name === 'RuntimeBoundary').document;
const deployer = bootstrapPolicies.filter(({ name }) => name !== 'RuntimeBoundary').map(({ document }) => document);
const rolePolicies = policiesOf(template).filter(({ type }) => type === 'IDENTITY_POLICY');

export const deployerMay = (action, resource, context) => decide(deployer, { action, resource, context });

/** A role may do what both its own policies and the boundary allow. @param {string} role  Its name in the template. */
export const roleMay = (role, action, resource) =>
  [rolePolicies.filter(({ name }) => name.startsWith(`${role}/`)).map(({ document }) => document), [boundary]].every((documents) => decide(documents, { action, resource }));

const TABLE = render({ 'Fn::GetAtt': ['DataTable', 'Arn'] }, template);
const ITEM_ACTIONS = { Put: 'PutItem', Update: 'UpdateItem', Delete: 'DeleteItem', ConditionCheck: 'ConditionCheckItem' };
const COMMAND_ACTIONS = { GetCommand: 'GetItem', QueryCommand: 'Query', PutCommand: 'PutItem', UpdateCommand: 'UpdateItem', DeleteCommand: 'DeleteItem', BatchWriteCommand: 'BatchWriteItem' };

/** The permissions of a DynamoDB command. A transaction needs those of its members; it has none of its own. */
function permissionsOf({ constructor: { name }, input }) {
  if (name === 'TransactWriteCommand') return input.TransactItems.flatMap((item) => Object.keys(item)).map((member) => [`dynamodb:${ITEM_ACTIONS[member]}`, TABLE]);
  if (!COMMAND_ACTIONS[name]) throw new Error(`Unknown command: ${name}`);
  return [[`dynamodb:${COMMAND_ACTIONS[name]}`, input.IndexName ? `${TABLE}/index/${input.IndexName}` : TABLE]];
}

/**
 * The same client, as a Lambda function has it: it refuses what the role of the function does not allow.
 * @param {{ send: (command: any) => Promise<any> }} documentClient
 * @param {string} role
 * @param {(action: string) => void} [onUse]  Is told every action that was needed.
 */
export const clientOfRole = (documentClient, role, onUse = () => {}) => ({
  async send(command) {
    for (const [action, resource] of permissionsOf(command)) {
      onUse(action);
      if (!roleMay(role, action, resource)) throw Object.assign(new Error(`${role} may not ${action} on ${resource}`), { name: 'AccessDeniedException' });
    }
    return documentClient.send(command);
  },
});
