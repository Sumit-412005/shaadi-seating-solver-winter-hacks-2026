/** Bundles the Lambda functions into infra/dist: `npm run build:lambda`. `sam build` then packages them. */
import { fileURLToPath } from 'node:url';
import { buildBundles } from './lib/bundle.js';

for (const { name, bytes } of await buildBundles(fileURLToPath(new URL('../dist/', import.meta.url)))) {
  console.log(`infra/dist/${name}/index.mjs  ${(bytes / 1024).toFixed(0)} KB`);
}
