import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, transformWithEsbuild } from 'vite';
import { createBundleReportPlugin } from './scripts/bundle-report.mjs';
import { isDocumentExportModule, lazyDocumentBuildPlugin } from './scripts/lazy-document-build.mjs';
import { writePostSocialPreviewHtml, writeStaticPageSocialPreviewHtml } from './scripts/post-social-preview.mjs';
import { startupPreloadPlugin } from './scripts/startup-preload.mjs';
import { transformGroupPasswordDerivationCommonJs } from './scripts/source-commonjs-compatibility.mjs';
import { normalizeThemeIdForHtml } from './scripts/theme-registry-core.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.resolve(__dirname, 'src');
const publicDir = path.resolve(__dirname, 'public');
const postsDir = path.resolve(__dirname, '..', 'posts');
const knownSessionsPath = path.resolve(__dirname, '..', 'known-sessions.json');
const redirectsPath = path.resolve(publicDir, '_redirects');
const groupPasswordDerivationCjsPath = path.resolve(__dirname, '..', 'shared', 'crypto', 'groupPasswordDerivation.cjs');
const appRelease = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')).version;
const themeRegistry = JSON.parse(fs.readFileSync(path.resolve(srcDir, 'scss', 'themes', 'registry.json'), 'utf8'));
const themeIds = Object.freeze(themeRegistry.themes.map(({ id }) => String(id)));
const lightThemeIds = themeRegistry.themes.filter(({ colorScheme }) => colorScheme === 'light').map(({ id }) => id);
const themeColors = themeRegistry.themes.map(({ id, themeColor }) => `${id}:${themeColor}`);
const publicSocialPreview = JSON.parse(
  fs.readFileSync(path.resolve(srcDir, 'variables', 'publicSocialPreview.json'), 'utf8'),
);
const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'Cross-Origin-Embedder-Policy': 'unsafe-none',
};

const normalizePublicUrlForHtml = (raw) => {
  const value = String(raw || '').trim();
  if (!value || value === '/') return '';
  return value.replace(/\/+$/, '');
};

export const normalizeDeploymentThemeForHtml = (raw) => {
  return normalizeThemeIdForHtml(raw, themeRegistry);
};

const normalizeBase = (raw) => {
  const value = String(raw || '').trim();
  if (!value || value === '/') return '/';
  if (/^[a-z][a-z\d+\-.]*:\/\//i.test(value)) {
    return value.endsWith('/') ? value : `${value}/`;
  }
  return `/${value.replace(/^\/+|\/+$/g, '')}/`;
};

const copyDirectoryExcluding = (sourceDir, outputDir, excludedRelativePaths = new Set()) => {
  if (!fs.existsSync(sourceDir)) return;
  fs.mkdirSync(outputDir, { recursive: true });
  for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
    const source = path.join(sourceDir, entry.name);
    const target = path.join(outputDir, entry.name);
    const relativePath = path.relative(publicDir, source).split(path.sep).join('/');
    if (excludedRelativePaths.has(relativePath)) continue;
    if (entry.isDirectory()) {
      copyDirectoryExcluding(source, target, excludedRelativePaths);
    } else if (entry.isFile()) {
      fs.copyFileSync(source, target);
    }
  }
};

const publicAssetContentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.mp4': 'video/mp4',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

const manualChunkGroups = [
  {
    name: 'vendor-react',
    patterns: [
      '/node_modules/@tanstack/query-core/',
      '/node_modules/@tanstack/query-persist-client-core/',
      '/node_modules/@tanstack/query-sync-storage-persister/',
      '/node_modules/@tanstack/react-query/',
      '/node_modules/@tanstack/react-query-persist-client/',
      '/node_modules/hoist-non-react-statics/',
      '/node_modules/prop-types/',
      '/node_modules/react/',
      '/node_modules/react-dom/',
      '/node_modules/react-redux/',
      '/node_modules/react-router/',
      '/node_modules/react-router-dom/',
      '/node_modules/redux/',
      '/node_modules/redux-thunk/',
      '/node_modules/scheduler/',
      '/node_modules/use-sync-external-store/',
    ],
  },
  {
    name: 'vendor-ethers',
    patterns: ['/node_modules/@ethersproject/', '/node_modules/ethers/'],
  },
  {
    name: 'vendor-wallet-core',
    patterns: ['/node_modules/@noble/', '/node_modules/@wagmi/', '/node_modules/viem/', '/node_modules/wagmi/'],
  },
  {
    name: 'vendor-wallet-connectors',
    patterns: ['/node_modules/@metamask/', '/node_modules/@rainbow-me/', '/node_modules/@walletconnect/'],
  },
  {
    name: 'vendor-arweave',
    patterns: [
      '/node_modules/arweave/',
      '/node_modules/arbundles/',
      // Only arweave imports bignumber.js; keep it lazy with the SDK.
      '/node_modules/bignumber.js/',
    ],
  },
  {
    name: 'vendor-visualization',
    patterns: [
      '/node_modules/d3',
      '/node_modules/delaunator/',
      '/node_modules/internmap/',
      '/node_modules/java-random/',
      '/node_modules/ml-',
      '/node_modules/ml-kmeans/',
      '/node_modules/react-simple-maps/',
      '/node_modules/robust-predicates/',
      '/node_modules/topojson-',
      '/node_modules/umap-js/',
    ],
  },

  {
    name: 'vendor-crypto-core',
    patterns: [
      '/node_modules/aes-js/',
      '/node_modules/bech32/',
      '/node_modules/hash.js/',
      '/node_modules/inherits/',
      '/node_modules/js-sha3/',
      '/node_modules/minimalistic-assert/',
      '/node_modules/scrypt-js/',
    ],
  },
  {
    name: 'vendor-crypto-zk-poseidon',
    patterns: ['/node_modules/poseidon-lite/'],
  },

  {
    name: 'vendor-media-audio',
    patterns: ['/node_modules/hark/', '/node_modules/recordrtc/'],
  },
  {
    name: 'vendor-ui',
    patterns: [
      '/node_modules/@fortawesome/',
      '/node_modules/@popperjs/',
      '/node_modules/@vanilla-extract/',
      '/node_modules/bootstrap/',
      '/node_modules/classnames/',
      '/node_modules/clsx/',
      '/node_modules/copy-to-clipboard/',
      '/node_modules/get-nonce/',
      '/node_modules/react-fast-compare/',
      '/node_modules/react-popper/',
      '/node_modules/react-remove-scroll',
      '/node_modules/react-style-singleton/',
      '/node_modules/react-transition-group/',
      '/node_modules/reactstrap/',
      '/node_modules/toggle-selection/',
      '/node_modules/use-callback-ref/',
      '/node_modules/use-sidecar/',
      '/node_modules/warning/',
    ],
  },
  {
    // Only lazy routes render QR codes, so keep them out of vendor-ui, which loads with AppShell.
    name: 'vendor-qrcode',
    patterns: ['/node_modules/dijkstrajs/', '/node_modules/qrcode/', '/node_modules/qrcode.react/'],
  },
  {
    // Only the lazy transcript-claim scanner reads QR codes; vendor-misc loads with every page.
    name: 'vendor-qr-reader',
    patterns: ['/node_modules/jsqr/'],
  },
  {
    name: 'vendor-polyfills',
    patterns: ['/node_modules/buffer/', '/node_modules/process/'],
  },
];

export const resolveManualChunk = (id) => {
  const normalizedId = String(id || '')
    .split(path.sep)
    .join('/');
  if (normalizedId === '\0commonjsHelpers.js' || normalizedId === '\0vite/preload-helper') return 'vendor-runtime';
  // Keep synchronous demo question seeds cacheable without folding them back
  // into AppShell; full demo result fixtures remain owned by lazy consumers.
  if (normalizedId.includes('/src/variables/demo/demo_2_question_seed.json')) {
    return 'demo-2-question-seed';
  }
  if (normalizedId.includes('/src/variables/demo/demo_polis_data.json')) {
    return 'demo-polis-data';
  }
  // The atlas's historical demo cases are most of DebateMap's size; keep them cacheable on their own.
  if (normalizedId.includes('/src/variables/demo/loophole_historical_cases.json')) {
    return 'demo-historical-cases';
  }
  // Test IDs are shared static data; keep them cacheable and out of the AppShell budget.
  if (normalizedId.includes('/src/utilities/e2eTestIds.json')) return 'e2e-test-ids';
  if (!normalizedId.includes('/node_modules/')) return undefined;
  // Preserve import() boundaries for document export and its dependencies.
  if (isDocumentExportModule(normalizedId)) return undefined;

  const group = manualChunkGroups.find(({ patterns }) => patterns.some((pattern) => normalizedId.includes(pattern)));

  return group ? group.name : 'vendor-misc';
};

const resolvePublicAssetPath = (requestUrl) => {
  const rawPathname = String(requestUrl || '')
    .split('?')[0]
    .split('#')[0];
  if (!rawPathname || rawPathname === '/') return null;
  let pathname;
  try {
    pathname = decodeURIComponent(rawPathname);
  } catch {
    return null;
  }
  const relativePath = pathname.replace(/^\/+/, '');
  if (!relativePath || relativePath === 'index.html') return null;
  // Match the static host for public directories such as /privacy/ and /terms/.
  const resolvedPath = path.resolve(publicDir, relativePath.endsWith('/') ? `${relativePath}index.html` : relativePath);
  if (!resolvedPath.startsWith(`${publicDir}${path.sep}`)) return null;
  return fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isFile() ? resolvedPath : null;
};

const resolvePostsAssetPath = (requestUrl) => {
  const rawPathname = String(requestUrl || '')
    .split('?')[0]
    .split('#')[0];
  if (!rawPathname || rawPathname === '/' || rawPathname === '/posts') return null;
  let pathname;
  try {
    pathname = decodeURIComponent(rawPathname);
  } catch {
    return null;
  }
  const relativePath = pathname.replace(/^\/+/, '');
  if (!relativePath.startsWith('posts/')) return null;
  const postRelativePath = relativePath.slice('posts/'.length);
  if (!postRelativePath) return null;
  const resolvedPath = path.resolve(postsDir, postRelativePath);
  if (!resolvedPath.startsWith(`${postsDir}${path.sep}`)) return null;
  return fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isFile() ? resolvedPath : null;
};

const readClientEnv = (mode) => {
  const loadedEnv = loadEnv(mode, __dirname, ['REACT_APP_', 'NEXT_PUBLIC_', 'PUBLIC_URL']);
  const reactAppEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key.startsWith('REACT_APP_') || key.startsWith('NEXT_PUBLIC_')),
  );
  const publicUrl = process.env.PUBLIC_URL ?? loadedEnv.PUBLIC_URL ?? '/';
  return {
    ...loadedEnv,
    ...reactAppEnv,
    // Netlify's build context (production, deploy-preview, branch-deploy): a preview's own commit has no
    // published Worker bundle, so the Admin page must not offer one.
    ...(process.env.NETLIFY && process.env.CONTEXT ? { REACT_APP_CE_NETLIFY_CONTEXT: process.env.CONTEXT } : {}),
    PUBLIC_URL: publicUrl,
    NODE_ENV: mode === 'production' ? 'production' : 'development',
  };
};

export const parsePublicBoolEnv = (raw, fallback = false) => {
  const normalized = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
};

export const resolveWalletRuntimeProfile = (clientEnv) => {
  const metaMaskConnectorEnabled = parsePublicBoolEnv(clientEnv.REACT_APP_CE_ENABLE_METAMASK_CONNECTOR, false);
  return {
    metaMaskConnectorEnabled,
    connectorModule: path.resolve(
      srcDir,
      'app',
      'runtime',
      metaMaskConnectorEnabled ? 'walletConnectorProfile.metamask.ts' : 'walletConnectorProfile.ts',
    ),
    uiModule: path.resolve(
      srcDir,
      'app',
      'runtime',
      metaMaskConnectorEnabled ? 'walletUiRuntime.metamask.tsx' : 'walletUiRuntime.tsx',
    ),
  };
};

const passkeyOnlyForbiddenModulePatterns = [
  /\/node_modules\/@rainbow-me\/rainbowkit\//i,
  /\/node_modules\/@walletconnect\//i,
  /\/node_modules\/wagmi\/(?:dist\/)?connectors\/metamask/i,
  /\/node_modules\/@wagmi\/.+\/metamask/i,
  /\/walletConnectorProfile\.metamask\.tsx?$/i,
  /\/walletUiRuntime\.metamask\.tsx?$/i,
  /\/metamask_icon_white\.png$/i,
];

export const findPasskeyOnlyForbiddenModules = (moduleIds) =>
  moduleIds
    .map((moduleId) =>
      String(moduleId || '')
        .split(path.sep)
        .join('/'),
    )
    .filter((moduleId) => passkeyOnlyForbiddenModulePatterns.some((pattern) => pattern.test(moduleId)));

const resolveExistingTsSibling = (request, importer) => {
  if (!request.endsWith('.js') || !importer) return null;
  if (importer.includes(`${path.sep}node_modules${path.sep}`)) return null;

  const candidates = [];
  const tsRequest = request.replace(/\.js$/, '.ts');

  if (request.startsWith('./') || request.startsWith('../')) {
    candidates.push(path.resolve(path.dirname(importer), tsRequest));
  } else if (path.isAbsolute(request) && request.startsWith(`${srcDir}${path.sep}`)) {
    candidates.push(tsRequest);
  } else if (request.startsWith('utilities/')) {
    candidates.push(path.resolve(srcDir, tsRequest));
  }

  return (
    candidates.find(
      (candidate) => !candidate.includes(`${path.sep}node_modules${path.sep}`) && fs.existsSync(candidate),
    ) || null
  );
};

const jsToTsCompatibilityPlugin = () => ({
  name: 'ce-js-to-ts-compatibility',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    const candidate = resolveExistingTsSibling(source, importer);
    if (!candidate) return null;
    return this.resolve(candidate, importer, { ...options, skipSelf: true });
  },
});

const jsxInJsCompatibilityPlugin = () => ({
  name: 'ce-jsx-in-js-compatibility',
  enforce: 'pre',
  async transform(code, id) {
    const [filePath] = id.split('?');
    if (!filePath.endsWith('.js') || !filePath.startsWith(srcDir)) return null;
    return transformWithEsbuild(code, id, {
      loader: 'jsx',
      jsx: 'automatic',
    });
  },
});

const sourceCommonJsCompatibilityPlugin = () => ({
  name: 'ce-source-commonjs-compatibility',
  enforce: 'pre',
  transform(code, id) {
    const [filePath] = id.split('?');
    if (path.resolve(filePath) !== groupPasswordDerivationCjsPath) return null;
    return {
      code: transformGroupPasswordDerivationCommonJs(code),
      map: null,
    };
  },
});

const walletProfileBundleGuardPlugin = (walletRuntimeProfile) => ({
  name: 'ce-wallet-profile-bundle-guard',
  apply: 'build',
  enforce: 'pre',
  // The optional connector's label lives in the shared translations. Emit the matching
  // catalogue before Vite hashes it, keeping the passkey-only asset check strict.
  load(id) {
    if (walletRuntimeProfile.metaMaskConnectorEnabled || !id.endsWith('.json?url')) return null;
    const file = path.normalize(id.slice(0, -4));
    if (path.dirname(file) !== path.join(srcDir, 'locales')) return null;
    const catalogue = JSON.parse(fs.readFileSync(file, 'utf8'));
    delete catalogue['Open Crypto Login (RainbowKit)'];
    const ref = this.emitFile({ type: 'asset', name: path.basename(file), source: JSON.stringify(catalogue) });
    return 'export default import.meta.ROLLUP_FILE_URL_' + ref + ';';
  },
  generateBundle(_outputOptions, bundle) {
    const moduleIds = Object.values(bundle).flatMap((output) =>
      output.type === 'chunk' ? Object.keys(output.modules) : [],
    );
    const forbiddenModuleMatches = walletRuntimeProfile.metaMaskConnectorEnabled
      ? []
      : findPasskeyOnlyForbiddenModules(moduleIds);

    if (forbiddenModuleMatches.length) {
      this.error(
        `Passkey-only build included forbidden wallet modules:\n${forbiddenModuleMatches
          .map((moduleId) => `- ${moduleId}`)
          .join('\n')}`,
      );
    }

    this.emitFile({
      type: 'asset',
      fileName: 'ce-wallet-profile.json',
      source: `${JSON.stringify(
        {
          version: 1,
          metaMaskConnectorEnabled: walletRuntimeProfile.metaMaskConnectorEnabled,
          passkeyOnlyBundleGuard: walletRuntimeProfile.metaMaskConnectorEnabled ? 'not-applicable' : 'passed',
        },
        null,
        2,
      )}\n`,
    });
  },
});

// Keep the browser and MCP on the same site. A fork without a directory
// must not forward session names to another installation.
export function directoryHostingRules(redirects, headers, configured, site) {
  const origin = String(configured || '').trim().replace(/\/$/, '');
  if (origin && !/^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.[a-z0-9][a-z0-9-]{0,62}\.workers\.dev$/.test(origin)) {
    throw new Error('REACT_APP_CE_SESSION_DIRECTORY_URL must be a directory Worker HTTPS origin.');
  }
  if (origin) return { redirects: redirects.replace('https://ce-session-directory.agalmic.workers.dev',origin), headers };
  if (/^https:\/\/contextengine\.sh\/?$/.test(site || '')) return {redirects,headers};
  return {
    redirects: redirects.replace(/^\/session-directory\/\* .*(?:\r?\n|$)/m,''),
    headers: headers.replace(/^\/known-sessions\.json\r?\n  X-CE-Session-Directory: v1(?:\r?\n|$)/m,''),
  };
}

const publicAssetsCompatibilityPlugin = (clientEnv) => ({
  name: 'ce-public-assets-compatibility',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const assetPath = resolvePublicAssetPath(req.url);
      if (!assetPath) {
        next();
        return;
      }
      const contentType = publicAssetContentTypes[path.extname(assetPath).toLowerCase()];
      if (contentType) res.setHeader('Content-Type', contentType);
      fs.createReadStream(assetPath).pipe(res);
    });
  },
  writeBundle(options) {
    const out = options.dir || path.resolve(__dirname, 'build');
    copyDirectoryExcluding(publicDir, out, new Set(['index.html']));
    const headers = path.join(out, '_headers');
    const redirects = path.join(out, '_redirects');
    const rules=directoryHostingRules(fs.readFileSync(redirects,'utf8'),fs.readFileSync(headers,'utf8'),
      clientEnv.REACT_APP_CE_SESSION_DIRECTORY_URL,process.env.URL);
    fs.writeFileSync(redirects,rules.redirects);
    fs.writeFileSync(headers,rules.headers);
  },
});

const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
// Netlify does not document how _headers paths with spaces, %, @ or non-ASCII match.
const SAFE_HEADER_RULE_PATH = /^[A-Za-z0-9._/-]+$/;

// One exact-path rule per emitted file. A wildcard /assets/* rule would also mark the
// 404 for a missing file immutable, pinning it in browsers across a rollback. A file
// with an unusual name gets no rule and just revalidates.
export const buildImmutableAssetHeaderRules = (fileNames, { base = '/', assetsDir = 'assets' } = {}) => {
  if (!String(base).startsWith('/')) return '';
  const prefix = `${String(base).replace(/\/+$/, '')}/`;
  return [...fileNames]
    .filter((fileName) => fileName.startsWith(`${assetsDir}/`))
    .map((fileName) => `${prefix}${fileName}`)
    .filter((rulePath) => SAFE_HEADER_RULE_PATH.test(rulePath))
    .sort()
    .map((rulePath) => `${rulePath}\n  Cache-Control: ${IMMUTABLE_CACHE_CONTROL}\n`)
    .join('');
};

export const immutableAssetHeadersPlugin = () => {
  let resolvedConfig = null;
  return {
    name: 'ce-immutable-asset-headers',
    apply: 'build',
    configResolved(config) {
      resolvedConfig = config;
    },
    // Runs after ce-public-assets-compatibility has copied public/_headers into outDir.
    writeBundle: {
      order: 'post',
      sequential: true,
      handler(options, bundle) {
        const rules = buildImmutableAssetHeaderRules(Object.keys(bundle), {
          base: resolvedConfig?.base,
          assetsDir: resolvedConfig?.build?.assetsDir,
        });
        if (!rules) return;
        const outDir = options.dir || resolvedConfig?.build?.outDir || path.resolve(__dirname, 'build');
        fs.appendFileSync(
          path.join(outDir, '_headers'),
          `\n# Generated at build: hashed files only, so a missing file is never cached as immutable.\n${rules}`,
        );
      },
    },
  };
};

export const bundledModuleIdsPlugin = ({
  rootDir = path.resolve(__dirname, '..'),
  modules = new Set(),
  emit = true,
} = {}) => ({
  name: 'ce-bundled-module-ids',
  apply: 'build',
  generateBundle(_options, bundle) {
    for (const output of Object.values(bundle)) {
      if (output.type !== 'chunk') continue;
      for (const raw of Object.keys(output.modules || {})) {
        const id = raw.replace(/^\0/, '').split('?')[0];
        if (path.isAbsolute(id)) modules.add(path.relative(rootDir, id).split(path.sep).join('/'));
      }
    }
  },
  writeBundle() {
    if (!emit) return;
    // License analysis needs resolved module paths, which may point outside the
    // checkout. Keep that private build input beside the other metafiles.
    const file = path.join(rootDir, 'dist/client.bundled-module-ids.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ moduleIds: [...modules].sort() }, null, 2)}\n`);
  },
});

const postsAssetsCompatibilityPlugin = () => ({
  name: 'ce-posts-assets-compatibility',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const assetPath = resolvePostsAssetPath(req.url);
      if (!assetPath) {
        next();
        return;
      }
      const contentType = publicAssetContentTypes[path.extname(assetPath).toLowerCase()];
      if (contentType) res.setHeader('Content-Type', contentType);
      fs.createReadStream(assetPath).pipe(res);
    });
  },
  writeBundle(options) {
    if (!fs.existsSync(postsDir)) return;
    const outputDir = options.dir || path.resolve(__dirname, 'build');
    fs.cpSync(postsDir, path.resolve(outputDir, 'posts'), {
      recursive: true,
    });
    writePostSocialPreviewHtml({ buildDir: outputDir, postsDir });
  },
});

// The site serves the repo's known-sessions.json unchanged, so agents resolve
// a normal session link the way the app does.
const knownSessionsFilePlugin = () => ({
  name: 'ce-known-sessions-file',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (String(req.url || '').split(/[?#]/, 1)[0] !== '/known-sessions.json') {
        next();
        return;
      }
      res.setHeader('Content-Type', publicAssetContentTypes['.json']);
      fs.createReadStream(knownSessionsPath).pipe(res);
    });
  },
  writeBundle(options) {
    fs.copyFileSync(
      knownSessionsPath,
      path.join(options.dir || path.resolve(__dirname, 'build'), 'known-sessions.json'),
    );
  },
});

// Netlify serves some public files at another address through exact-path 200
// rewrites in _redirects, such as /skill.md for agent-guide.md. The dev and
// preview servers follow the same rewrites.
const EXACT_PUBLIC_PATH = /^\/[^*:]*$/;
const publicRewritesPlugin = () => {
  const rewriteRequests = (server) => {
    const rewrites = new Map(
      fs
        .readFileSync(redirectsPath, 'utf8')
        .split('\n')
        .map((line) => line.trim().split(/\s+/))
        .filter(([from, to, status]) => status === '200' && EXACT_PUBLIC_PATH.test(from) && EXACT_PUBLIC_PATH.test(to))
        .map(([from, to]) => [from, to]),
    );
    server.middlewares.use((req, _res, next) => {
      const url = String(req.url || '');
      const pathname = url.split(/[?#]/, 1)[0];
      if (rewrites.has(pathname)) req.url = `${rewrites.get(pathname)}${url.slice(pathname.length)}`;
      next();
    });
  };
  return { name: 'ce-public-rewrites', configureServer: rewriteRequests, configurePreviewServer: rewriteRequests };
};

// Crawler-facing copies of selected SPA routes with their own canonical URL.
const staticPageSocialPreviewPlugin = () => ({
  name: 'ce-static-page-social-preview',
  writeBundle: {
    // Wait until the built index and copied public assets are available.
    order: 'post',
    sequential: true,
    handler(options) {
      const outputDir = options.dir || path.resolve(__dirname, 'build');
      writeStaticPageSocialPreviewHtml({ buildDir: outputDir, pages: publicSocialPreview.staticPages });
    },
  },
});

export default defineConfig(({ mode }) => {
  const clientEnv = readClientEnv(mode);
  const walletRuntimeProfile = resolveWalletRuntimeProfile(clientEnv);
  const bundledModules = new Set();

  return {
    appType: 'spa',
    base: normalizeBase(clientEnv.PUBLIC_URL),
    publicDir: false,
    envPrefix: ['VITE_', 'REACT_APP_', 'NEXT_PUBLIC_'],
    define: {
      'process.env': JSON.stringify(clientEnv),
      // Sent with feedback, so its readers know which release it is about.
      __CE_APP_RELEASE__: JSON.stringify(appRelease),
    },
    plugins: [
      sourceCommonJsCompatibilityPlugin(),
      jsxInJsCompatibilityPlugin(),
      react(),
      jsToTsCompatibilityPlugin(),
      walletProfileBundleGuardPlugin(walletRuntimeProfile),
      lazyDocumentBuildPlugin(),
      bundledModuleIdsPlugin({ modules: bundledModules }),
      ...(process.env.CE_BUNDLE_REPORT === '1' ? [createBundleReportPlugin({ rootDir: __dirname })] : []),
      publicRewritesPlugin(),
      publicAssetsCompatibilityPlugin(clientEnv),
      immutableAssetHeadersPlugin(),
      startupPreloadPlugin(),
      postsAssetsCompatibilityPlugin(),
      knownSessionsFilePlugin(),
      staticPageSocialPreviewPlugin(),
      {
        name: 'ce-public-url-html-compatibility',
        transformIndexHtml(html) {
          return html
            .replace(/__PUBLIC_URL__/g, normalizePublicUrlForHtml(clientEnv.PUBLIC_URL))
            .replace(/__CE_DEFAULT_THEME__/g, normalizeDeploymentThemeForHtml(clientEnv.REACT_APP_CE_DEFAULT_THEME))
            .replace(/__CE_THEME_IDS__/g, themeIds.join(' '))
            .replace(/__CE_LIGHT_THEME_IDS__/g, lightThemeIds.join(' '))
            .replace(/__CE_THEME_COLORS__/g, themeColors.join(' '));
        },
      },
    ],
    worker: { plugins: [bundledModuleIdsPlugin({ modules: bundledModules, emit: false })] },
    resolve: {
      // Shared sources above the Vite root must use the client's ethers install.
      dedupe: ['ethers'],
      alias: [
        { find: /^.*\/walletConnectorProfile\.js$/, replacement: walletRuntimeProfile.connectorModule },
        { find: /^.*\/walletUiRuntime\.js$/, replacement: walletRuntimeProfile.uiModule },
        { find: 'assets', replacement: path.resolve(srcDir, 'assets') },
        { find: 'components', replacement: path.resolve(srcDir, 'components') },
        { find: 'utilities', replacement: path.resolve(srcDir, 'utilities') },
        { find: 'variables', replacement: path.resolve(srcDir, 'variables') },
        { find: '@ce-shared', replacement: path.resolve(__dirname, '..', 'shared') },
        { find: /^buffer$/, replacement: path.resolve(__dirname, 'node_modules', 'buffer', 'index.js') },
        { find: /^node:buffer$/, replacement: path.resolve(__dirname, 'node_modules', 'buffer', 'index.js') },
        { find: /^@metamask\/superstruct$/, replacement: path.resolve(srcDir, 'shims', 'metamask-superstruct.ts') },
      ],
    },
    server: {
      headers,
    },
    preview: {
      headers,
    },
    css: {
      // Keep PostCSS disabled unless a Vite-specific config is reintroduced.
      // The retired PurgeCSS setup stripped CSS Module selectors before the
      // app could reference their generated class names.
      postcss: { plugins: [] },
      preprocessorOptions: {
        scss: {
          includePaths: [srcDir],
        },
      },
    },
    build: {
      outDir: path.resolve(__dirname, 'build'),
      emptyOutDir: true,
      manifest: 'vite-bundle-manifest.json',
      modulePreload: {
        // WebKit can reuse a failed modulepreload even after a reload. Let import() fetch the
        // sign-in dialog itself so a later tap can retry. Keep preloading its dependencies.
        resolveDependencies(file, deps, { hostType }) {
          return hostType === 'js' && /(^|\/)LoginAndSettingsModal-[^/]+\.js$/.test(file)
            ? deps.filter((dep) => dep !== file)
            : deps;
        },
      },
      rollupOptions: {
        input: [path.resolve(__dirname, 'index.html'), path.resolve(__dirname, 'oauth/google-callback.html')],
        output: {
          manualChunks: resolveManualChunk,
        },
      },
    },
    optimizeDeps: {
      esbuildOptions: {
        loader: {
          '.js': 'jsx',
        },
      },
      include: [
        // The export-only Worker must not trigger a full dev-page reload on the first download.
        '@breezystack/lamejs',
        'buffer',
        'process/browser',
        '@ce-shared/crypto/groupPasswordDerivation.cjs',
        '@ce-shared/rpcDefaults.cjs',
      ],
    },
  };
});
