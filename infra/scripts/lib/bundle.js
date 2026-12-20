/**
 * Bundles the Lambda functions.
 *
 * SAM's own esbuild support installs the dependencies of one folder from the npm registry. Ours are
 * workspace packages (`@shaadi/*`), which exist only in this repository, so the bundles are made here, from
 * the installed workspace and its lock file. Everything a function needs is inside its bundle, also the AWS
 * SDK, so that AWS runs the versions that were tested.
 */
import { rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** One bundle per file in `packages/backend/src/aws` that exports handlers. */
export const BUNDLES = ['api', 'workflow', 'cleanup'];

/** Code that must not be deployed: the local backend, tests, scripts and the table in memory. */
const isDevelopmentCode = (file) => !file.includes('node_modules') && /packages\/backend\/src\/local\/|\/(test|scripts|fixtures)\/|inMemoryTable/.test(file);

/**
 * @param {string} outdir  Is deleted first.
 * @returns {Promise<Array<{ name: string, file: string, bytes: number }>>}
 */
export async function buildBundles(outdir) {
  await rm(outdir, { recursive: true, force: true });
  const { metafile } = await build({
    absWorkingDir: ROOT,
    entryPoints: Object.fromEntries(BUNDLES.map((name) => [`${name}/index`, `./packages/backend/src/aws/${name}.js`])),
    outdir,
    outExtension: { '.js': '.mjs' },
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    minifySyntax: true,
    minifyWhitespace: true,
    // Step Functions matches errors by class name, and stack traces stay readable.
    keepNames: true,
    // The AWS SDK contains CommonJS modules that call `require` for parts of Node.js.
    banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
    metafile: true,
    logLevel: 'warning',
  });
  const inBundles = Object.values(metafile.outputs).flatMap(({ inputs }) =>
    Object.entries(inputs)
      .filter(([, { bytesInOutput }]) => bytesInOutput > 0)
      .map(([file]) => file),
  );
  const leaked = [...new Set(inBundles.filter(isDevelopmentCode))];
  if (leaked.length > 0) throw new Error(`Development code in a bundle: ${leaked.join(', ')}`);
  return Promise.all(
    BUNDLES.map(async (name) => {
      const file = join(outdir, name, 'index.mjs');
      return { name, file, bytes: (await stat(file)).size };
    }),
  );
}
