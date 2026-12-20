import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/** Only with a running DynamoDB Local (`npm run test:dynamodb-local`). Without the endpoint there is no such project, so the script fails instead of passing without a test. */
const dynamoDbLocal = process.env.DYNAMODB_LOCAL_ENDPOINT
  ? [{ test: { name: 'dynamodb-local', include: ['packages/persistence/test/integration/dynamoDbLocal.test.js'], environment: 'node', testTimeout: 60_000 } }]
  : [];

/** Only inside `npm run test:dynamodb-aws`, which creates the temporary table and deletes it at the end. */
const dynamoDbAws = process.env.DYNAMODB_AWS_TEST_TABLE
  ? [{ test: { name: 'dynamodb-aws', include: ['packages/persistence/test/integration/dynamoDbAws.test.js'], environment: 'node', testTimeout: 180_000, hookTimeout: 60_000 } }]
  : [];

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'domain',
          include: ['packages/domain/test/**/*.test.js'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'validator',
          include: ['packages/validator/test/**/*.test.js'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'optimizer',
          include: ['packages/optimizer/test/**/*.test.js'],
          environment: 'node',
          testTimeout: 60_000,
        },
      },
      {
        test: {
          name: 'persistence',
          include: ['packages/persistence/test/**/*.test.js'],
          exclude: ['packages/persistence/test/integration/**'],
          environment: 'node',
          testTimeout: 60_000,
        },
      },
      {
        test: {
          name: 'backend',
          include: ['packages/backend/test/**/*.test.js'],
          environment: 'node',
          testTimeout: 60_000,
        },
      },
      {
        test: {
          name: 'infra',
          include: ['infra/test/**/*.test.js'],
          environment: 'node',
          testTimeout: 60_000,
        },
      },
      {
        // The web app is tested with its own Vite settings, but without its `.env.local`.
        plugins: [react()],
        root: 'apps/web',
        envDir: false,
        test: {
          name: 'web',
          include: ['test/**/*.test.{js,jsx}'],
          environment: 'jsdom',
          setupFiles: ['test/setup.js'],
          testTimeout: 30_000,
        },
      },
      ...dynamoDbLocal,
      ...dynamoDbAws,
    ],
  },
});
