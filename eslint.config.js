import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

const REACT_AND_VITE_IMPORTS = ['react', 'react-dom', 'react/*', 'react-dom/*', 'vite'];
const AWS_SDK_IMPORTS = ['@aws-sdk/*'];
const AMPLIFY_ALL_IMPORTS = ['aws-amplify', 'aws-amplify/*'];

/** Packages of the root `devDependencies`. Code that is deployed must not need them, because they are not deployed. */
const DEV_DEPENDENCIES = ['vitest', 'vitest/*', '@vitest/*', 'fast-check', 'aws-sdk-client-mock', 'eslint', 'eslint/*', '@eslint/*', 'globals', 'esbuild', 'jsonata', 'yaml', '@vitejs/*', 'tailwindcss', '@tailwindcss/*', '@testing-library/*', 'jsdom', 'playwright', 'eslint-plugin-react-hooks', '@aws-sdk/client-accessanalyzer', '@aws-sdk/client-amplify', '@aws-sdk/client-cloudformation', '@aws-sdk/client-cloudwatch-logs', '@aws-sdk/client-cognito-identity-provider', '@aws-sdk/client-sts'];

/** Folders with code for tests and development. */
const DEV_FOLDERS = ['**/test/**', '**/scripts/**', '**/local/**', '**/fixtures/**'];

/** For the `patterns` of every block about deployed code. A later block replaces the rule of an earlier one, so each block has to list it. */
const NO_DEVELOPMENT_CODE = {
  group: [...DEV_DEPENDENCIES, ...DEV_FOLDERS],
  message: 'Deployed code (packages/*/src) must not import development tools, tests, scripts, or the local backend in src/local.',
};

/** fast-check 5 returns promises, also for synchronous properties. Un-awaited, a test passes whatever its property finds. */
const AWAIT_FAST_CHECK = [
  {
    selector: ':not(AwaitExpression) > CallExpression[callee.object.name="fc"][callee.property.name=/^(assert|sample|statistics)$/]',
    message: 'fast-check 5 returns a promise, also for synchronous properties: write `await fc.assert(...)` in an async test.',
  },
  {
    selector: 'ImportDeclaration[source.value="fast-check"] > :not(Literal, ImportNamespaceSpecifier[local.name="fc"])',
    message: "Write `import * as fc from 'fast-check'`, so that the rule above finds every un-awaited `fc.assert`.",
  },
];

const DOMAIN_BOUNDARY = {
  group: [
    ...REACT_AND_VITE_IMPORTS,
    ...AWS_SDK_IMPORTS,
    ...AMPLIFY_ALL_IMPORTS,
    '@shaadi/*',
    'node:*',
    '**/packages/validator/**',
    '**/packages/optimizer/**',
    '**/packages/persistence/**',
    '**/packages/backend/**',
    '**/apps/**',
  ],
  message:
    'packages/domain must remain pure standard JS with zero dependencies on React, Vite, AWS, Node built-ins, or other workspace packages.',
};

const VALIDATOR_BOUNDARY = {
  group: [
    ...REACT_AND_VITE_IMPORTS,
    ...AWS_SDK_IMPORTS,
    ...AMPLIFY_ALL_IMPORTS,
    '@shaadi/optimizer',
    '@shaadi/persistence',
    '@shaadi/backend',
    '@shaadi/web',
    '**/packages/optimizer/**',
    '**/packages/persistence/**',
    '**/packages/backend/**',
    '**/apps/**',
  ],
  message:
    'packages/validator may only import @shaadi/domain (never React, Vite, AWS SDK, optimizer, persistence, backend, or web).',
};

const OPTIMIZER_BOUNDARY = {
  group: [
    ...REACT_AND_VITE_IMPORTS,
    ...AWS_SDK_IMPORTS,
    ...AMPLIFY_ALL_IMPORTS,
    '@shaadi/persistence',
    '@shaadi/backend',
    '@shaadi/web',
    '**/packages/persistence/**',
    '**/packages/backend/**',
    '**/apps/**',
  ],
  message:
    'packages/optimizer may only import @shaadi/domain and @shaadi/validator (never React, Vite, AWS SDK, persistence, backend, or web).',
};

const PERSISTENCE_BOUNDARY = {
  group: [
    ...REACT_AND_VITE_IMPORTS,
    ...AMPLIFY_ALL_IMPORTS,
    '@shaadi/validator',
    '@shaadi/optimizer',
    '@shaadi/backend',
    '@shaadi/web',
    '**/packages/validator/**',
    '**/packages/optimizer/**',
    '**/packages/backend/**',
    '**/apps/**',
  ],
  message:
    'packages/persistence may only import @shaadi/domain and @aws-sdk/* DynamoDB packages.',
};

const BACKEND_BOUNDARY = {
  group: [
    ...REACT_AND_VITE_IMPORTS,
    ...AMPLIFY_ALL_IMPORTS,
    '@shaadi/web',
    '**/apps/**',
  ],
  message: 'packages/backend must never import React, Vite, Amplify, or apps/web.',
};

const WEB_BOUNDARY = {
  paths: [
    {
      name: 'aws-amplify',
      message:
        'apps/web may import aws-amplify/auth only (never the root aws-amplify barrel).',
    },
  ],
  patterns: [
    {
      group: [
        ...AWS_SDK_IMPORTS,
        '@shaadi/optimizer',
        '@shaadi/persistence',
        '@shaadi/backend',
        '**/packages/optimizer/**',
        '**/packages/persistence/**',
        '**/packages/backend/**',
      ],
      message:
        'apps/web may import @shaadi/domain, @shaadi/validator, and aws-amplify/auth only (never @aws-sdk/*, optimizer, persistence, or backend).',
    },
    {
      regex: '^aws-amplify/(?!auth$).+',
      message:
        'apps/web may import aws-amplify/auth only (other aws-amplify subpaths are restricted).',
    },
  ],
};

/** Amplify can be configured only through its root. So the sign-in file may import this one name, and no other file may. */
const WEB_SIGN_IN_BOUNDARY = { ...WEB_BOUNDARY, paths: [{ name: 'aws-amplify', allowImportNames: ['Amplify'], message: 'Take only `Amplify` from the root of aws-amplify.' }] };

/** The boundaries of the other packages contain this already. */
const NO_VITE = { group: ['vite'], message: NO_DEVELOPMENT_CODE.message };

/** The table in memory is for tests and the local backend. In AWS, the data must reach DynamoDB. */
const NO_IN_MEMORY_TABLE = { group: ['@shaadi/persistence'], importNames: ['createInMemoryTable'], message: 'Deployed code must not keep its data in memory.' };

/** The same ban for `import()`, which `no-restricted-imports` does not check. */
const NO_DYNAMIC_DEVELOPMENT_CODE = {
  selector: 'ImportExpression[source.value=/^(vitest|fast-check|aws-sdk-client-mock|eslint|globals|esbuild|jsonata|yaml|vite|tailwindcss|jsdom|playwright|eslint-plugin-react-hooks|@vitest|@vitejs|@tailwindcss|@testing-library|@eslint|@aws-sdk\\u002Fclient-(accessanalyzer|amplify|cloudformation|cloudwatch-logs|cognito-identity-provider|sts))(\\u002F|$)|(^|\\u002F)(test|scripts|local|fixtures)\\u002F/]',
  message: NO_DEVELOPMENT_CODE.message,
};

/** A block for the deployed code of one package: its own boundary and the ban on development code. */
const deployedCode = (files, boundary, ...patterns) => ({
  files,
  ignores: ['packages/backend/src/local/**'],
  rules: {
    'no-restricted-imports': ['error', { ...boundary, patterns: [...boundary.patterns, NO_DEVELOPMENT_CODE, ...patterns] }],
    'no-restricted-syntax': ['error', ...AWAIT_FAST_CHECK, NO_DYNAMIC_DEVELOPMENT_CODE],
  },
});

export default [
  {
    ignores: ['node_modules/**', 'coverage/**', '**/dist/**', '**/.aws-sam/**'],
  },
  {
    files: ['**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: {
        ...globals.es2024,
        ...globals.node,
      },
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      eqeqeq: ['error', 'always'],
      'no-var': 'error',
      'prefer-const': 'error',
      'no-restricted-syntax': ['error', ...AWAIT_FAST_CHECK],
    },
  },
  {
    files: ['packages/domain/test/**/*.js'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                ...REACT_AND_VITE_IMPORTS,
                ...AWS_SDK_IMPORTS,
                ...AMPLIFY_ALL_IMPORTS,
                '@shaadi/validator',
                '@shaadi/optimizer',
                '@shaadi/persistence',
                '@shaadi/backend',
                '@shaadi/web',
              ],
              message: 'packages/domain tests may only depend on packages/domain and test utilities.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/validator/**/*.js'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [VALIDATOR_BOUNDARY] }],
    },
  },
  {
    files: ['packages/optimizer/**/*.js'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [OPTIMIZER_BOUNDARY] }],
    },
  },
  {
    files: ['packages/persistence/**/*.js'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [PERSISTENCE_BOUNDARY] }],
    },
  },
  {
    files: ['packages/backend/**/*.js'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [BACKEND_BOUNDARY] }],
    },
  },
  {
    files: ['apps/web/**/*.{js,jsx}'],
    plugins: { 'react-hooks': reactHooks },
    languageOptions: {
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: {
        ...globals.es2024,
        ...globals.browser,
      },
    },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      'no-restricted-imports': ['error', WEB_BOUNDARY],
    },
  },
  {
    // The tests run the app against the real backend code, in one process.
    files: ['apps/web/test/**/*.{js,jsx}'],
    languageOptions: { globals: globals.node },
    rules: { 'no-restricted-imports': 'off' },
  },
  deployedCode(['packages/domain/src/**/*.js'], { patterns: [DOMAIN_BOUNDARY] }),
  deployedCode(['packages/validator/src/**/*.js'], { patterns: [VALIDATOR_BOUNDARY] }),
  deployedCode(['packages/optimizer/src/**/*.js'], { patterns: [OPTIMIZER_BOUNDARY] }),
  deployedCode(['packages/persistence/src/**/*.js'], { patterns: [PERSISTENCE_BOUNDARY] }),
  deployedCode(['packages/backend/src/**/*.js'], { patterns: [BACKEND_BOUNDARY] }, NO_IN_MEMORY_TABLE),
  deployedCode(['apps/web/src/**/*.{js,jsx}'], WEB_BOUNDARY, NO_VITE),
  deployedCode(['apps/web/src/auth/cognito.js'], WEB_SIGN_IN_BOUNDARY, NO_VITE),
];
