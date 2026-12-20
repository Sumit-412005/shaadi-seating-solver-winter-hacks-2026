/**
 * The lint rules that keep development code out of deployed code (`ARCHITECTURE.md` §2). Each rule is
 * checked in both directions: what it must refuse, and what it must leave alone.
 */
import { globSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, test } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const eslint = new ESLint({ cwd: ROOT });

/** The boundary rules that this code breaks in this file. The file does not have to exist. */
async function brokenRules(file, code) {
  const [{ messages }] = await eslint.lintText(`${code}\n`, { filePath: `${ROOT}${file}` });
  expect(messages.filter((m) => m.fatal)).toEqual([]);
  return messages.filter((m) => ['no-restricted-imports', 'no-restricted-syntax'].includes(m.ruleId)).map((m) => m.ruleId);
}

const DEPLOYED = ['packages/domain/src', 'packages/validator/src', 'packages/optimizer/src', 'packages/persistence/src', 'packages/backend/src', 'packages/backend/src/services', 'packages/backend/src/handlers/http/routes', 'apps/web/src'];
const DEVELOPMENT_IMPORTS = ['vitest', 'vitest/config', 'fast-check', 'aws-sdk-client-mock', 'eslint', '@eslint/js', 'globals', 'esbuild', 'jsonata', 'yaml', 'vite', '@vitejs/plugin-react', 'tailwindcss', '@testing-library/user-event', 'jsdom', 'playwright', './local/localBackend.js', '../local/httpEvent.js', '../../src/local/localServer.js', '../test/helpers/backend.js', '../../test/fixtures/data.js', '../scripts/dev-server.js'];

describe('deployed code', () => {
  test.each(DEPLOYED)('%s must not import development code', async (folder) => {
    for (const source of DEVELOPMENT_IMPORTS) {
      expect(await brokenRules(`${folder}/example.js`, `import '${source}';`), source).toEqual(['no-restricted-imports']);
      expect(await brokenRules(`${folder}/example.js`, `export * from '${source}';`), source).toContain('no-restricted-imports');
      expect(await brokenRules(`${folder}/example.js`, `await import('${source}');`), source).toEqual(['no-restricted-syntax']);
    }
  });

  /** These clients are for the scripts in `infra`. The packages above may not use any AWS client, so only these two need the rule. */
  test.each(['packages/persistence/src', 'packages/backend/src/aws'])('%s must not import the AWS clients of the scripts', async (folder) => {
    for (const source of ['accessanalyzer', 'amplify', 'cloudformation', 'cloudwatch-logs', 'cognito-identity-provider', 'sts'].map((name) => `@aws-sdk/client-${name}`)) {
      expect(await brokenRules(`${folder}/example.js`, `import '${source}';`), source).toEqual(['no-restricted-imports']);
      expect(await brokenRules(`${folder}/example.js`, `await import('${source}');`), source).toEqual(['no-restricted-syntax']);
    }
  });

  test('the backend must not keep its data in memory', async () => {
    expect(await brokenRules('packages/backend/src/app.js', "import { createInMemoryTable } from '@shaadi/persistence';")).toEqual(['no-restricted-imports']);
    expect(await brokenRules('packages/backend/src/app.js', "import { createRepositories, createDynamoTable } from '@shaadi/persistence';")).toEqual([]);
  });

  test.each([
    ['packages/domain/src/example.js', ['./enums.js', './sampleData/wedding400.js']],
    ['packages/validator/src/example.js', ['@shaadi/domain', './constraints/index.js']],
    ['packages/optimizer/src/example.js', ['@shaadi/domain', '@shaadi/validator', './state.js']],
    ['packages/persistence/src/example.js', ['@shaadi/domain', '@aws-sdk/client-dynamodb', '@aws-sdk/lib-dynamodb', './table/inMemoryTable.js']],
    ['packages/backend/src/example.js', ['@shaadi/domain', '@shaadi/validator', '@shaadi/optimizer', '@shaadi/persistence', '@aws-sdk/client-sfn', '@aws-sdk/client-lambda', 'node:crypto', './utils/ids.js', './validation/fields.js']],
    ['apps/web/src/example.js', ['react', 'react-dom/client', 'aws-amplify/auth', '@shaadi/domain', '@shaadi/validator', './locale/en.js']],
  ])('%s may import what it needs when it runs', async (file, sources) => {
    for (const source of sources) {
      expect(await brokenRules(file, `import '${source}';`), source).toEqual([]);
      expect(await brokenRules(file, `await import('${source}');`), source).toEqual([]);
    }
  });

  test.each([
    ['packages/domain/src/example.js', ['@shaadi/validator', 'react', 'node:fs', '@aws-sdk/client-dynamodb']],
    ['packages/validator/src/example.js', ['@shaadi/optimizer', '@shaadi/backend', 'react']],
    ['packages/optimizer/src/example.js', ['@shaadi/persistence', '@shaadi/backend', '@aws-sdk/client-dynamodb']],
    ['packages/persistence/src/example.js', ['@shaadi/optimizer', '@shaadi/backend', 'react']],
    ['packages/backend/src/example.js', ['react', 'aws-amplify', '@shaadi/web']],
    ['packages/backend/src/local/example.js', ['react', '@shaadi/web']],
    ['apps/web/src/example.js', ['@aws-sdk/client-dynamodb', 'aws-amplify', 'aws-amplify/api', '@shaadi/optimizer', '@shaadi/backend']],
  ])('%s still has the boundary of its module', async (file, sources) => {
    for (const source of sources) expect(await brokenRules(file, `import '${source}';`), source).toEqual(['no-restricted-imports']);
  });
});

test('only the sign-in file may import from the root of aws-amplify, and only the configuration', async () => {
  expect(await brokenRules('apps/web/src/auth/cognito.js', "import { Amplify } from 'aws-amplify';")).toEqual([]);
  expect(await brokenRules('apps/web/src/auth/cognito.js', "import { Amplify, Hub } from 'aws-amplify';")).toEqual(['no-restricted-imports']);
  expect(await brokenRules('apps/web/src/auth/cognito.js', "import { post } from 'aws-amplify/api';")).toEqual(['no-restricted-imports']);
  expect(await brokenRules('apps/web/src/example.js', "import { Amplify } from 'aws-amplify';")).toEqual(['no-restricted-imports']);
});

test.each(['packages/backend/src/local/example.js', 'packages/backend/scripts/example.js', 'packages/backend/test/example.test.js', 'packages/persistence/test/example.test.js', 'packages/optimizer/test/example.test.js', 'packages/validator/scripts/example.js'])('%s may use development code', async (file) => {
  for (const source of ['vitest', '../src/local/localBackend.js', './local/httpEvent.js', '../test/helpers/example.js']) expect(await brokenRules(file, `import '${source}';`), source).toEqual([]);
});

/** The manifest side of the same boundary: a package that is not declared would be missing after the deployment. */
test.each(['domain', 'validator', 'optimizer', 'persistence', 'backend'])('packages/%s declares every package that its source imports', (name) => {
  const folder = `${ROOT}packages/${name}`;
  const { dependencies = {} } = JSON.parse(readFileSync(`${folder}/package.json`, 'utf8'));
  const imported = new Set();
  for (const file of globSync('src/**/*.js', { cwd: folder })) {
    const code = readFileSync(`${folder}/${file}`, 'utf8');
    for (const [, source] of code.matchAll(/^(?:import|export)\s[^;]*?from\s+'([^']+)'|^import\s+'([^']+)'/gm)) {
      if (source && !source.startsWith('.') && !source.startsWith('node:') && !builtinModules.includes(source)) imported.add(source.split('/').slice(0, source.startsWith('@') ? 2 : 1).join('/'));
    }
  }
  expect([...imported].filter((source) => !(source in dependencies))).toEqual([]);
  expect([...imported].sort()).toEqual(Object.keys(dependencies).sort());
});
