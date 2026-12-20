/** Rules for the infrastructure that `sam validate` does not know. */
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { TABLE_DEFINITION } from '../../packages/persistence/test/helpers/tableDefinition.js';
import { REGION, STACK_NAME } from '../scripts/lib/session.js';
import { policiesOf, render } from '../scripts/lib/template.js';
import { bootstrap } from './helpers/iam.js';
import { template } from './helpers/workflow.js';

const ofType = (type) => Object.entries(template.Resources).filter(([, resource]) => resource.Type === type);
const functions = ofType('AWS::Serverless::Function');
const statementsOf = (document) => document.Statement.map((s) => ({ ...s, Action: [s.Action].flat(), Resource: [s.Resource].flat() }));
/** Whether an IAM pattern with `*` covers a name. */
const covers = (pattern, name) => new RegExp(`^${pattern.split('*').map(RegExp.escape).join('.*')}$`).test(name);

describe('data', () => {
  test('the table has the keys and the index that the tests use', () => {
    const { BillingMode, AttributeDefinitions, KeySchema, GlobalSecondaryIndexes } = template.Resources.DataTable.Properties;
    expect({ BillingMode, AttributeDefinitions, KeySchema, GlobalSecondaryIndexes }).toEqual(TABLE_DEFINITION);
  });

  test('no deployment can delete the table or the users', () => {
    for (const name of ['DataTable', 'UserPool']) expect(template.Resources[name], name).toMatchObject({ DeletionPolicy: 'Retain', UpdateReplacePolicy: 'Retain' });
    expect(template.Resources.DataTable.Properties).toMatchObject({ DeletionProtectionEnabled: true, PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true } });
    expect(template.Resources.UserPool.Properties.DeletionProtection).toBe('ACTIVE');
  });

  test('every function has a log group, and no log is kept forever', () => {
    const groups = ofType('AWS::Logs::LogGroup');
    expect(groups).toHaveLength(4);
    for (const [name, { Properties }] of groups) expect(Properties.RetentionInDays, name).toEqual({ Ref: 'LogRetentionDays' });
    const names = groups.map(([name]) => name);
    for (const [name, { Properties }] of functions) expect(names, name).toContain(Properties.LoggingConfig.LogGroup.Ref);
  });
});

describe('access', () => {
  test('every route needs a sign-in, except the health check', () => {
    const { DefaultAuthorizer, Authorizers } = template.Resources.HttpApi.Properties.Auth;
    expect(render(Authorizers[DefaultAuthorizer].JwtConfiguration, template)).toEqual({ issuer: `https://cognito-idp.${REGION}.amazonaws.com/<UserPool>`, audience: ['<UserPoolClient>'] });
    const routes = functions.flatMap(([name, { Properties }]) => Object.values(Properties.Events ?? {}).map((event) => ({ name, ...event })));
    expect(routes.map(({ name, Type, Properties: { Method, Path, Auth } }) => [name, Type, Method, Path, Auth?.Authorizer ?? DefaultAuthorizer])).toEqual([
      ['ApiFunction', 'HttpApi', 'GET', '/api/v1/health', 'NONE'],
      ...['GET', 'POST', 'PATCH', 'DELETE'].map((method) => ['ApiFunction', 'HttpApi', method, '/api/v1/{proxy+}', 'Cognito']),
    ]);
    for (const [name, { Properties }] of functions) expect(Properties, name).not.toHaveProperty('FunctionUrlConfig');
  });

  test('only the pages of the web app may call the API from a browser', () => {
    const { AllowOrigins, AllowHeaders, AllowMethods } = template.Resources.HttpApi.Properties.CorsConfiguration;
    // With a function in place of the list, SAM drops the other settings, and the API has no CORS at all.
    expect(AllowOrigins).toEqual(['http://localhost:5173', { 'Fn::If': ['HasWebApp', { Ref: 'WebAppOrigin' }, { Ref: 'AWS::NoValue' }] }]);
    expect(template.Parameters.WebAppOrigin.Default).toBe('');
    const allowed = new RegExp(`^(?:${template.Parameters.WebAppOrigin.AllowedPattern})$`);
    for (const origin of ['', 'https://main.d1.amplifyapp.com']) expect(origin).toMatch(allowed);
    for (const origin of ['*', 'http://example.com', 'https://example.com/', 'https://*.example.com']) expect(origin).not.toMatch(allowed);
    expect([AllowHeaders, AllowMethods]).toEqual([['authorization', 'content-type'], ['GET', 'POST', 'PATCH', 'DELETE']]);
  });

  test('the roles name their actions and resources, and stay inside the boundary of the bootstrap stack', () => {
    const boundary = statementsOf(policiesOf(bootstrap).find(({ name }) => name === 'RuntimeBoundary').document);
    const policies = policiesOf(template).filter(({ type }) => type === 'IDENTITY_POLICY');
    expect(policies).toHaveLength(5);
    for (const { name, document } of policies) {
      for (const { Action, Resource } of statementsOf(document)) {
        for (const action of Action) {
          expect(action, name).not.toContain('*');
          for (const resource of Resource) {
            // `:*` at the end means the streams of one log group.
            expect(resource.replace(/:\*$/, ''), name).not.toContain('*');
            expect(boundary.some((s) => s.Action.includes(action) && s.Resource.some((pattern) => covers(pattern, resource))), `${name}: ${action} on ${resource}`).toBe(true);
          }
        }
      }
    }
    const { ManagedPolicyName } = render(bootstrap.Resources.RuntimeBoundary.Properties, bootstrap);
    const roles = ofType('AWS::IAM::Role');
    for (const [name, { Properties }] of roles) expect(render(Properties.PermissionsBoundary, template), name).toBe(`arn:aws:iam::123456789012:policy/${ManagedPolicyName}`);
    for (const [name, { Properties }] of functions) expect(roles.map(([role]) => role), name).toContain(Properties.Role['Fn::GetAtt'][0]);
  });

  test('the deployer cannot get more permissions than it has', () => {
    const all = policiesOf(bootstrap).filter(({ name }) => name !== 'RuntimeBoundary').flatMap(({ document }) => statementsOf(document));
    const allowed = all.filter((s) => s.Effect === 'Allow');
    const iam = [...new Set(allowed.flatMap((s) => s.Action).filter((action) => /^(\*|iam:|sts:)/.test(action)))].sort();
    expect(iam).toEqual([
      'iam:CreateRole', 'iam:CreateServiceLinkedRole', 'iam:DeleteRole', 'iam:DeleteRolePolicy', 'iam:GetRole', 'iam:GetRolePolicy', 'iam:ListAttachedRolePolicies', 'iam:ListRolePolicies',
      'iam:PassRole', 'iam:PutRolePolicy', 'iam:TagRole', 'iam:UntagRole', 'iam:UpdateAssumeRolePolicy', 'iam:UpdateRole',
    ]);
    const having = (action) => allowed.filter((s) => s.Action.includes(action));
    const writing = ['iam:CreateRole', 'iam:PutRolePolicy', 'iam:DeleteRolePolicy', 'iam:UpdateRole', 'iam:UpdateAssumeRolePolicy', 'iam:DeleteRole'];
    for (const s of writing.flatMap(having)) expect(s.Condition).toEqual({ StringEquals: { 'iam:PermissionsBoundary': 'arn:aws:iam::123456789012:policy/shaadi-seating-dev-boundary' } });
    for (const s of having('iam:PassRole')) {
      expect(s.Resource).toEqual(['arn:aws:iam::123456789012:role/shaadi-seating-solver-dev-*']);
      expect(s.Condition).toEqual({ StringEquals: { 'iam:PassedToService': ['lambda.amazonaws.com', 'states.amazonaws.com'] } });
    }
  });

  test('deleting the stack, the data or the users stays with the owner of the account', () => {
    const all = policiesOf(bootstrap).flatMap(({ document }) => statementsOf(document));
    const allowed = all.filter((s) => s.Effect === 'Allow');
    const table = 'arn:aws:dynamodb:ap-south-1:123456789012:table/shaadi-seating-dev';
    for (const action of ['cloudformation:DeleteStack', 'cognito-idp:DeleteUserPool']) expect(allowed.flatMap((s) => s.Action)).not.toContain(action);
    const deleting = allowed.filter((s) => s.Action.includes('dynamodb:DeleteTable')).flatMap((s) => s.Resource);
    expect(deleting).toEqual(['arn:aws:dynamodb:ap-south-1:123456789012:table/shaadi-contract-test-*']);
    expect(covers(deleting[0], table)).toBe(false);
    expect(all.some((s) => s.Effect === 'Deny' && s.Action.includes('dynamodb:DeleteTable') && s.Resource.includes(table))).toBe(true);
  });

  test('the browser client has no secret, and no file has a credential or an account ID', () => {
    expect(template.Resources.UserPoolClient.Properties.GenerateSecret).toBe(false);
    for (const file of ['template.yaml', 'samconfig.toml', 'bootstrap/deployer.yaml', 'statemachine/optimization-workflow.asl.json']) {
      expect(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), file).not.toMatch(/\b(AKIA|ASIA)[A-Z0-9]{16}\b|\b\d{12}\b/);
    }
  });
});

describe('deployment', () => {
  test('the identity template has no YAML aliases, because CloudFormation gets it as it is', () => {
    expect(readFileSync(new URL('../bootstrap/deployer.yaml', import.meta.url), 'utf8')).not.toMatch(/(^|[\s[,])[&*][A-Za-z]/m);
  });

  test('the folder for artifacts is the one that the deployer may use', () => {
    expect(readFileSync(new URL('../samconfig.toml', import.meta.url), 'utf8')).toContain(`s3_prefix = "${STACK_NAME}"`);
  });

  test('goes to the stack and region of the development environment, with the project tags', () => {
    const config = readFileSync(new URL('../samconfig.toml', import.meta.url), 'utf8');
    for (const line of [`stack_name = "${STACK_NAME}"`, `region = "${REGION}"`, 'tags = "Project=ShaadiSeatingSolver Environment=development ManagedBy=SAM"']) expect(config).toContain(line);
  });

  test('uses only services that are paid by use', () => {
    const types = new Set(Object.values(template.Resources).map(({ Type }) => Type));
    expect([...types].sort()).toEqual([
      'AWS::Cognito::UserPool', 'AWS::Cognito::UserPoolClient', 'AWS::DynamoDB::Table', 'AWS::IAM::Role', 'AWS::Logs::LogGroup',
      'AWS::Serverless::Function', 'AWS::Serverless::HttpApi', 'AWS::Serverless::StateMachine',
    ]);
    for (const [name, { Properties }] of functions) for (const field of ['VpcConfig', 'ProvisionedConcurrencyConfig']) expect(Properties, name).not.toHaveProperty(field);
  });
});
