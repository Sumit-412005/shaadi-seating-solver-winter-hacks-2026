/** What the deployment identity and the roles may do, request by request. AWS has the last word; see ARCHITECTURE.md (section 11.4). */
import { describe, expect, test } from 'vitest';
import { template } from './helpers/workflow.js';
import { bootstrap, deployerMay, roleMay } from './helpers/iam.js';

const AT = 'ap-south-1:123456789012';
const API = 'arn:aws:apigateway:ap-south-1::';
const POOL = `arn:aws:cognito-idp:${AT}:userpool/ap-south-1_abc`;
const BUCKET = 'arn:aws:s3:::aws-sam-cli-managed-default-samclisourcebucket-x1';
const ROLE = 'arn:aws:iam::123456789012:role/shaadi-seating-solver-dev-ApiFunctionRole-X1';
const LOGS = `arn:aws:logs:${AT}:log-group:`;
const WEB_APP = `arn:aws:amplify:${AT}:apps/d1example`;
const OTHER_APP = `arn:aws:amplify:${AT}:apps/d2other`;
const cloudFormation = { 'aws:CalledViaFirst': 'cloudformation.amazonaws.com' };
const ours = { 'aws:ResourceTag/Project': 'ShaadiSeatingSolver' };
const newAndOurs = { ...cloudFormation, 'aws:RequestTag/Project': 'ShaadiSeatingSolver' };
const foreign = { 'aws:ResourceTag/Project': 'SomethingElse' };
const withBoundary = { 'iam:PermissionsBoundary': 'arn:aws:iam::123456789012:policy/shaadi-seating-dev-boundary' };
const inThisAccount = { 'aws:ResourceAccount': '123456789012' };

describe('the deployer may', () => {
  test.each([
    ['create the bucket of the SAM CLI', 's3:CreateBucket', BUCKET],
    ['tag this bucket', 's3:TagResource', BUCKET],
    ['upload an artifact', 's3:PutObject', `${BUCKET}/shaadi-seating-solver-dev/0123abcd`, inThisAccount],
    ['read an artifact', 's3:GetObject', `${BUCKET}/shaadi-seating-solver-dev/0123abcd.template`, inThisAccount],
    ['create a role with the boundary', 'iam:CreateRole', ROLE, withBoundary],
    ['give such a role its inline policy', 'iam:PutRolePolicy', ROLE, withBoundary],
    ['change the trust policy of such a role', 'iam:UpdateAssumeRolePolicy', ROLE, withBoundary],
    ['pass a role to Lambda', 'iam:PassRole', ROLE, { 'iam:PassedToService': 'lambda.amazonaws.com' }],
    ['import the HTTP API through CloudFormation', 'apigateway:PUT', `${API}/apis`, cloudFormation],
    ['create its stage, even if the stage does not count as tagged yet', 'apigateway:POST', `${API}/apis/a1/stages`, newAndOurs],
    ['give the new stage its tags', 'apigateway:TagResource', `${API}/apis/a1/stages`, cloudFormation],
    ['tag the API through CloudFormation', 'apigateway:PUT', `${API}/tags/arn%3Aaws%3Aapigateway`, cloudFormation],
    ['import the API again', 'apigateway:PUT', `${API}/apis/a1`, ours],
    ['change its stage', 'apigateway:PATCH', `${API}/apis/a1/stages/$default`, ours],
    ['create the user pool through CloudFormation', 'cognito-idp:CreateUserPool', '*', newAndOurs],
    ['tag it while it is created', 'cognito-idp:TagResource', POOL, cloudFormation],
    ['change the user pool', 'cognito-idp:UpdateUserPool', POOL, ours],
    ['create and delete a test user', 'cognito-idp:AdminDeleteUser', POOL, ours],
    ['create the table', 'dynamodb:CreateTable', `arn:aws:dynamodb:${AT}:table/shaadi-seating-dev`],
    ['query the index of a temporary table', 'dynamodb:Query', `arn:aws:dynamodb:${AT}:table/shaadi-contract-test-0a1b/index/GSI1`],
    ['delete a temporary table', 'dynamodb:DeleteTable', `arn:aws:dynamodb:${AT}:table/shaadi-contract-test-0a1b`],
    ['create the log group of the API', 'logs:CreateLogGroup', `${LOGS}/aws/apigateway/shaadi-seating-dev`],
    ['search the logs of a function', 'logs:FilterLogEvents', `${LOGS}/aws/lambda/shaadi-seating-dev-api`],
    ['create the state machine', 'states:CreateStateMachine', `arn:aws:states:${AT}:stateMachine:shaadi-seating-dev-optimization`],
    ['read the address of the web app', 'cloudformation:DescribeStacks', `arn:aws:cloudformation:${AT}:stack/shaadi-seating-dev-identity/0a1b`],
    ['create a deployment of the web app', 'amplify:CreateDeployment', `${WEB_APP}/branches/main`],
    ['start it', 'amplify:StartDeployment', `${WEB_APP}/branches/main/deployments/start`],
    ['look at its progress', 'amplify:GetJob', `${WEB_APP}/branches/main/jobs/0000000001`],
    ['execute a change set of the stack', 'cloudformation:ExecuteChangeSet', `arn:aws:cloudformation:${AT}:stack/shaadi-seating-solver-dev/0a1b`],
  ])('%s', (_, action, resource, context) => expect(deployerMay(action, resource, context)).toBe(true));
});

describe('the deployer may not', () => {
  test.each([
    ['change an API of another project', 'apigateway:PATCH', `${API}/apis/b2`, foreign],
    ['delete an API of another project', 'apigateway:DELETE', `${API}/apis/b2`, { ...foreign, ...cloudFormation }],
    ['delete an API without tags', 'apigateway:DELETE', `${API}/apis/b2`],
    ['put its tag on an API by a direct call', 'apigateway:PUT', `${API}/tags/arn%3Aaws%3Aapigateway`, { 'aws:RequestTag/Project': 'ShaadiSeatingSolver' }],
    ['create a stage by a direct call', 'apigateway:POST', `${API}/apis/b2/stages`, { 'aws:RequestTag/Project': 'ShaadiSeatingSolver' }],
    ['tag a stage by a direct call', 'apigateway:TagResource', `${API}/apis/b2/stages`, { 'aws:RequestTag/Project': 'ShaadiSeatingSolver' }],
    ['change a REST API', 'apigateway:PATCH', `${API}/restapis/b2`, ours],
    ['delete users of another project', 'cognito-idp:AdminDeleteUser', POOL, foreign],
    ['set a password in a user pool without tags', 'cognito-idp:AdminSetUserPassword', POOL],
    ['put its tag on a user pool by a direct call', 'cognito-idp:TagResource', POOL, { 'aws:RequestTag/Project': 'ShaadiSeatingSolver' }],
    ['create a user pool without the tag', 'cognito-idp:CreateUserPool', '*', cloudFormation],
    ['delete its own user pool', 'cognito-idp:DeleteUserPool', POOL, { ...ours, ...cloudFormation }],
    ['delete the table with the weddings', 'dynamodb:DeleteTable', `arn:aws:dynamodb:${AT}:table/shaadi-seating-dev`, cloudFormation],
    ['write into the table with the weddings', 'dynamodb:PutItem', `arn:aws:dynamodb:${AT}:table/shaadi-seating-dev`],
    ['create a role without the boundary', 'iam:CreateRole', ROLE],
    ['create a role with another boundary', 'iam:CreateRole', ROLE, { 'iam:PermissionsBoundary': 'arn:aws:iam::aws:policy/AdministratorAccess' }],
    ['attach a managed policy', 'iam:AttachRolePolicy', ROLE, withBoundary],
    ['remove the boundary of a role', 'iam:DeleteRolePermissionsBoundary', ROLE, withBoundary],
    ['change the boundary', 'iam:CreatePolicyVersion', 'arn:aws:iam::123456789012:policy/shaadi-seating-dev-boundary'],
    ['pass a role to CloudFormation', 'iam:PassRole', ROLE, { 'iam:PassedToService': 'cloudformation.amazonaws.com' }],
    ['pass a role of another project', 'iam:PassRole', 'arn:aws:iam::123456789012:role/admin', { 'iam:PassedToService': 'lambda.amazonaws.com' }],
    ['upload outside the folder of the project', 's3:PutObject', `${BUCKET}/other-project/0123`, inThisAccount],
    ['upload to a bucket of another account', 's3:PutObject', `${BUCKET}/shaadi-seating-solver-dev/0123`, { 'aws:ResourceAccount': '999999999999' }],
    ['use another bucket', 's3:GetObject', 'arn:aws:s3:::photos/shaadi-seating-solver-dev/0123', inThisAccount],
    ['delete the stack', 'cloudformation:DeleteStack', `arn:aws:cloudformation:${AT}:stack/shaadi-seating-solver-dev/0a1b`],
    ['change its own stack', 'cloudformation:CreateChangeSet', `arn:aws:cloudformation:${AT}:stack/shaadi-seating-dev-identity/0a1b`],
    ['create an Amplify app', 'amplify:CreateApp', `arn:aws:amplify:${AT}:apps/*`, { 'aws:RequestTag/Project': 'ShaadiSeatingSolver' }],
    ['change the settings of the web app', 'amplify:UpdateApp', WEB_APP],
    ['delete the web app', 'amplify:DeleteApp', WEB_APP],
    ['upload to another branch of the web app', 'amplify:CreateDeployment', `${WEB_APP}/branches/other`],
    ['upload to another app', 'amplify:CreateDeployment', `${OTHER_APP}/branches/main`],
    ['read another app, whose settings may have secrets', 'amplify:GetApp', OTHER_APP],
    ['work in another region', 'lambda:CreateFunction', 'arn:aws:lambda:us-east-1:123456789012:function:shaadi-seating-dev-api'],
  ])('%s', (_, action, resource, context) => expect(deployerMay(action, resource, context)).toBe(false));
});

describe('the roles', () => {
  const functions = Object.values(template.Resources).filter(({ Type }) => Type === 'AWS::Serverless::Function');

  test('every function may write into its own log group and into no other', () => {
    const groupOf = ({ Properties }) => template.Resources[Properties.LoggingConfig.LogGroup.Ref].Properties.LogGroupName['Fn::Sub'].replace('${Stage}', 'dev');
    const groups = [...new Set(functions.map(groupOf)), '/aws/lambda/another-project'];
    for (const f of functions) {
      for (const action of ['logs:CreateLogStream', 'logs:PutLogEvents']) {
        const allowed = groups.filter((group) => roleMay(f.Properties.Role['Fn::GetAtt'][0], action, `${LOGS}${group}:log-stream:2026/12/19/function[$LATEST]0a1b`));
        expect(allowed, `${f.Properties.Handler} ${action}`).toEqual([groupOf(f)]);
      }
    }
  });

  test('only the API may start the workflow and the cleanup, and only the workflow may call its tasks', () => {
    const machine = `arn:aws:states:${AT}:stateMachine:shaadi-seating-dev-optimization`;
    const call = (name) => `arn:aws:lambda:${AT}:function:shaadi-seating-dev-${name}`;
    const roles = Object.entries(template.Resources).filter(([, { Type }]) => Type === 'AWS::IAM::Role').map(([name]) => name);
    const having = (action, resource) => roles.filter((role) => roleMay(role, action, resource));
    expect(having('states:StartExecution', machine)).toEqual(['ApiFunctionRole']);
    expect(having('lambda:InvokeFunction', call('cleanup-event'))).toEqual(['ApiFunctionRole']);
    for (const task of ['load-and-check', 'optimize-and-stage', 'verify-staged-plan', 'finalize-job', 'mark-job-failed']) expect(having('lambda:InvokeFunction', call(task)), task).toEqual(['OptimizationWorkflowRole']);
  });

  test('they have inline policies only, because the deployer may not attach managed ones', () => {
    const roles = Object.entries(template.Resources).filter(([, { Type }]) => Type === 'AWS::IAM::Role');
    expect(roles).toHaveLength(5);
    for (const [name, { Properties }] of roles) expect(Properties, name).not.toHaveProperty('ManagedPolicyArns');
    // Without a role of its own, SAM would generate one for it, with a managed policy and without the boundary.
    for (const { Properties } of [...functions, template.Resources.OptimizationWorkflow]) expect(Properties.Role).toBeDefined();
  });
});

test('the web app is hosted without a Git provider and without a role, and always answers with the page of the app', () => {
  const { WebApp, WebAppBranch } = bootstrap.Resources;
  for (const field of ['Repository', 'OauthToken', 'AccessToken', 'IAMServiceRole', 'ComputeRoleArn', 'EnvironmentVariables']) expect(WebApp.Properties).not.toHaveProperty(field);
  expect(WebApp.Properties.CustomRules).toEqual([{ Source: '</^[^.]+$/>', Target: '/index.html', Status: '200' }]);
  const isPage = (path) => new RegExp(WebApp.Properties.CustomRules[0].Source.slice(2, -2)).test(path);
  expect(['/login', '/events', '/events/evt_01MA5FG3EM6FN31ZCHCWSE0821/plans/pln_01MA5FG3EM6FN31ZCHCWSE0821'].every(isPage)).toBe(true);
  expect(['/index.html', '/favicon.svg', '/assets/index-KtP7I85I.js', '/assets/marcellus-latin-400-normal-86dSXJnk.woff2'].some(isPage)).toBe(false);
  expect(WebAppBranch.Properties).toMatchObject({ BranchName: 'main', EnableAutoBuild: false });
});

test('what the conditions look for is really set: the project tag on the user pool, the API and its stage', () => {
  expect(template.Resources.UserPool.Properties.UserPoolTags).toEqual({ Project: 'ShaadiSeatingSolver' });
  // SAM writes the tags of an HttpApi into its definition and on its stage.
  expect(template.Resources.HttpApi.Properties.Tags).toEqual({ Project: 'ShaadiSeatingSolver' });
});
