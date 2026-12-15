import { copyFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const workerDir = resolve(root, 'workers/sessionDirectory');
const templateDir = resolve(root, 'deploy/cloudflare/session-directory');

export async function buildDirectoryTemplate(outDir = resolve(root, 'dist/session-directory')) {
  await build({
    absWorkingDir: root,
    entryPoints: [resolve(workerDir, 'index.mjs')],
    outfile: resolve(outDir, 'index.mjs'),
    bundle: true,
    format: 'esm',
    target: 'es2022',
    plugins: [{
      name: 'reserved-session-slugs',
      setup(builder) {
        // The directory only needs the reserved names, never the associated addresses.
        builder.onLoad({ filter: /known-sessions\.json$/ }, async ({ path }) => {
          const sessions = JSON.parse(await readFile(path, 'utf8'));
          const reserved = Object.fromEntries(Object.keys(sessions).map((slug) => [slug, null]));
          return { contents: JSON.stringify(reserved), loader: 'json' };
        });
      },
    }],
  });
  await copyFile(resolve(workerDir, 'schema.sql'), resolve(outDir, 'schema.sql'));
  await copyFile(resolve(root, 'LICENSE'), resolve(outDir, 'LICENSE'));
  for (const file of ['wrangler.jsonc', 'README.md']) {
    await copyFile(resolve(templateDir, file), resolve(outDir, file));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildDirectoryTemplate();
  console.log('Built dist/session-directory/. See its README.md for local testing and deployment.');
}
