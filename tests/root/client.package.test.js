'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const test = require('node:test');
const { existsSync, readFileSync } = require('node:fs');
const { resolve } = require('node:path');

const rootDir = resolve(__dirname, '..', '..');

const readJson = (relativePath) => JSON.parse(readFileSync(resolve(rootDir, relativePath), 'utf8'));
const readText = (relativePath) => readFileSync(resolve(rootDir, relativePath), 'utf8');
const sha256 = (relativePath) =>
  createHash('sha256')
    .update(readFileSync(resolve(rootDir, relativePath)))
    .digest('hex');

test('root and client packages require the same supported Node and npm versions', () => {
  const rootPackage = readJson('package.json');
  const rootLock = readJson('package-lock.json');
  const clientPackage = readJson('client/package.json');

  assert.deepEqual(rootPackage.engines, clientPackage.engines);
  assert.deepEqual(rootLock?.packages?.['']?.engines, clientPackage.engines);
});

test('client dev/build scripts stay rooted at / while package homepage points to the live site', () => {
  const pkg = readJson('client/package.json');

  assert.equal(pkg?.homepage, 'https://contextengine.sh/');
  assert.equal(pkg?.scripts?.dev, 'PUBLIC_URL=/ vite --host 0.0.0.0 --port 3000');
  assert.equal(pkg?.scripts?.build, 'PUBLIC_URL=/ vite build');
});

test('client installs use strict peer resolution without a package npmrc shim', () => {
  const lock = readJson('client/package-lock.json');
  const domPeer = lock?.packages?.['node_modules/@testing-library/dom'];

  assert.equal(existsSync(resolve(rootDir, 'client/.npmrc')), false);
  assert.equal(domPeer?.version, '10.4.1');
  assert.equal(domPeer?.peer, true);
});

test('Netlify builds the client from the repository-root deployment contract', () => {
  const configPath = resolve(rootDir, 'netlify.toml');

  assert.equal(existsSync(configPath), true);
  assert.equal(existsSync(resolve(rootDir, 'client/netlify.toml')), false);

  const config = readFileSync(configPath, 'utf8');
  assert.match(config, /\[build\]/);
  assert.match(config, /base\s*=\s*"client"/);
  assert.match(
    config,
    /command\s*=\s*"npm ci && REACT_APP_CE_CLOUDFLARE_NATIVE_DEPLOY_REPLAY_COMMIT=\$COMMIT_REF npm run build"/
  );
  assert.match(config, /publish\s*=\s*"build"/);
  assert.match(config, /NODE_VERSION\s*=\s*"20"/);
  assert.match(
    config,
    /from\s*=\s*"\/demo\/dacc"[\s\S]*?to\s*=\s*"\/about"[\s\S]*?status\s*=\s*301/
  );
  assert.match(
    config,
    /from\s*=\s*"\/\*"[\s\S]*?to\s*=\s*"\/index\.html"[\s\S]*?status\s*=\s*200/
  );
  // Missing hashed assets must 404 before the SPA rewrite can answer them with HTML that
  // the year-long /assets cache header would pin; the moved preview image redirects.
  const previewRedirect = config.search(
    /from\s*=\s*"\/assets\/img\/context-engine-social-preview-square\.png"\s*to\s*=\s*"\/context-engine-social-preview-square\.png"\s*status\s*=\s*301/
  );
  const missingAssetRule = config.search(/from\s*=\s*"\/assets\/\*"\s*to\s*=\s*"\/404\.html"\s*status\s*=\s*404/);
  const wellKnownRule = config.search(/from\s*=\s*"\/\.well-known\/\*"\s*to\s*=\s*"\/404\.html"\s*status\s*=\s*404/);
  const agentGuideRule = config.search(/from\s*=\s*"\/skill\.md"\s*to\s*=\s*"\/agent-guide\.md"\s*status\s*=\s*200/);
  const spaFallback = config.search(/from\s*=\s*"\/\*"/);
  assert.ok(previewRedirect > 0 && previewRedirect < missingAssetRule, 'preview redirect precedes the asset 404');
  assert.ok(missingAssetRule > 0 && missingAssetRule < spaFallback, 'asset 404 precedes the SPA fallback');
  // Agents probing /.well-known/ get a 404, not the app shell's 200.
  assert.ok(wellKnownRule > 0 && wellKnownRule < spaFallback, '/.well-known/ 404 precedes the SPA fallback');
  // Agents read the guide at /skill.md, which the SPA fallback would answer with the app.
  assert.ok(agentGuideRule > 0 && agentGuideRule < spaFallback, '/skill.md rewrite precedes the SPA fallback');
  // Addresses an agent guesses for the guide go to it, not to the app's page, empty until it runs.
  for (const guess of ['/agents', '/agents.md', '/agent-guide']) {
    const rule = config.search(
      new RegExp(`from\\s*=\\s*"${guess.replace('.', '\\.')}"\\s*to\\s*=\\s*"/skill\\.md"\\s*status\\s*=\\s*302`),
    );
    assert.ok(rule > 0 && rule < spaFallback, `${guess} redirect precedes the SPA fallback`);
  }
  // A forced rule would shadow real hashed files.
  assert.doesNotMatch(config, /force\s*=/);
  // The 404 target must exist, and it stays a static page that the CSP allows.
  const notFoundPage = readText('client/public/404.html');
  assert.match(notFoundPage, /^<!doctype html>/i);
  assert.doesNotMatch(notFoundPage, /<script|style=/i);

  // Each listed session's questions pass through to its catalog, generated from known-sessions.json
  // (scripts/sync-known-session-catalogs.js; scripts/public-discovery.test.js checks each rule).
  const redirects = readText('client/public/_redirects');
  // Each has its JSON catalog and its Markdown pages: the index, a page, and a page of another size.
  const generated = /# known-session-catalogs: generated from known-sessions\.json\n((?:\/questions\/[a-z0-9-]+(?:\.md|\/:page|\/size\/:size\/:page)? https:\/\/\S+ 200\n)+)# \/known-session-catalogs\n/;
  assert.match(redirects, generated);
  assert.equal(
    redirects.replace(generated, ''),
    [
      '/demo/dacc /about 301',
      '/assets/img/context-engine-social-preview-square.png /context-engine-social-preview-square.png 301',
      '/assets/* /404.html 404',
      '/.well-known/* /404.html 404',
      '/skill.md /agent-guide.md 200',
      '/agents /skill.md 302',
      '/agents.md /skill.md 302',
      '/agent-guide /skill.md 302',
      '/session-directory/* https://ce-session-directory.agalmic.workers.dev/:splat 200',
      '/* /index.html 200',
      '',
    ].join('\n'),
  );
});

test('client HTML shell leaves route-specific canonical metadata to runtime head sync', () => {
  const html = readText('client/index.html');

  assert.doesNotMatch(
    html,
    /<meta\s+property="og:url"\s+content="https:\/\/contextengine\.xyz\/"\s*\/?>/
  );
  assert.doesNotMatch(
    html,
    /<link\s+rel="canonical"\s+href="https:\/\/contextengine\.xyz\/"\s*\/?>/
  );
});

test('client HTML shell seeds structured data with the public GitHub repository', () => {
  const html = readText('client/index.html');

  assert.match(html, /application\/ld\+json/);
  assert.match(html, /"sameAs":\s*\["https:\/\/github\.com\/AgalmicSoftware\/context-engine"\]/);
  assert.doesNotMatch(html, /"@type":\s*"WebPage"/);
});

test('client serves its own fonts: Open Sans 300-800 with italics, Poppins 400-800 and Barlow Condensed 800', () => {
  const css = readText('client/src/assets/css/_webFonts.scss');
  const faces = [...css.matchAll(/@font-face \{([^}]*)\}/g)].map(([, body]) => ({
    family: body.match(/font-family: '([^']+)'/)[1],
    style: body.match(/font-style: (\w+)/)[1],
    weight: body.match(/font-weight: ([^;]+);/)[1],
    file: body.match(/url\('\.\.\/([^']+)'\)/)[1],
    display: body.match(/font-display: (\w+)/)[1],
  }));
  const kinds = new Set(faces.map(({ family, style, weight }) => `${family} ${style} ${weight}`));
  // Minimal uses Open Sans at 600-800, so the variable weight range comes instead of synthesized bold.
  // Barlow Condensed 800 is the headline face of the personal analysis picture card.
  assert.deepEqual(
    [...kinds].sort(),
    [
      'Barlow Condensed normal 800',
      'Open Sans italic 300 800',
      'Open Sans normal 300 800',
      'Poppins normal 400',
      'Poppins normal 600',
      'Poppins normal 700',
      'Poppins normal 800',
    ],
  );
  for (const face of faces) {
    assert.equal(face.display, 'swap');
    assert.ok(existsSync(resolve(rootDir, 'client/src/assets', face.file)), face.file);
  }
  assert.match(readText('client/src/assets/css/contextEngine.scss'), /@use 'webFonts';/);
});

test('client HTML shell description stays aligned with the README framing', () => {
  const html = readText('client/index.html');

  assert.match(html, /AI-enhanced deliberation and negotiation in large groups/);
  assert.match(html, /cryptographic access control/);
});

const readHeaderRules = () => {
  const rules = {};
  let current = null;
  readText('client/public/_headers')
    .split('\n')
    .forEach((line) => {
      if (!line.trim() || line.trim().startsWith('#')) return;
      if (!/^\s/.test(line)) {
        current = {};
        rules[line.trim()] = current;
        return;
      }
      const separator = line.indexOf(':');
      current[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
    });
  return rules;
};

test('client static headers enforce script and wallet worker CSP with matching benchmark script policies', () => {
  const headers = readHeaderRules()['/*'];
  // scripts/lib/client-security-headers.test.js checks the actual published bytes.
  const scripts = headers['Content-Security-Policy'].match(/(?:^|; )script-src ([^;]+)/)?.[1];
  assert.match(scripts, /^'self'(?: 'sha256-[a-zA-Z0-9+/]{43}=')+$/);

  assert.equal(headers['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.equal(
    headers['Content-Security-Policy'],
    `frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; script-src ${scripts}; worker-src 'self' blob:`,
  );
  const reportOnly = Object.fromEntries(
    headers['Content-Security-Policy-Report-Only'].split(';').map((directive) => {
      const [name, ...sources] = directive.trim().split(/\s+/);
      return [name, sources.join(' ')];
    }),
  );
  assert.deepEqual(reportOnly, {
    'default-src': "'self'",
    'script-src': scripts,
    'style-src': "'self' 'unsafe-inline'",
    'img-src': "'self' data: blob: https:",
    'font-src': "'self' data:",
    'connect-src': "'self' https: wss:",
    'worker-src': "'self' blob:",
    // Document Library previews PDFs in a blob: frame.
    'frame-src': 'https: blob:',
    'media-src': "'self' data: blob: https:",
    'object-src': "'none'",
    'base-uri': "'self'",
    'form-action': "'self'",
    'frame-ancestors': "'none'",
  });
});

test('client static headers pin HTTPS, stop sniffing and allow only the site its microphone and camera', () => {
  const headers = readHeaderRules()['/*'];

  assert.equal(headers['Strict-Transport-Security'], 'max-age=31536000');
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(
    headers['Permissions-Policy'],
    'camera=(self), microphone=(self), display-capture=(), geolocation=(), payment=(), usb=()',
  );
  // Fonts come from the site itself: no page asks a font service for them.
  assert.doesNotMatch(readText('client/index.html'), /fonts\.(googleapis|gstatic)\.com/);
});

test('client isolation headers come from the host, not ignored meta tags', () => {
  const headers = readHeaderRules()['/*'];

  // Browsers ignore COOP/COEP in <meta http-equiv>; auth popups rely on the HTTP headers.
  assert.doesNotMatch(readText('client/index.html'), /http-equiv="Cross-Origin-/i);
  assert.equal(headers['Cross-Origin-Opener-Policy'], 'same-origin-allow-popups');
  assert.equal(headers['Cross-Origin-Embedder-Policy'], 'unsafe-none');
});

test('client static headers cache only existing versioned media and leave assets to build rules', () => {
  const rules = readHeaderRules();

  // Overlapping Netlify rules combine values, so the catch-all rule must not set caching.
  ['Cache-Control', 'Pragma', 'Expires'].forEach((name) => assert.equal(rules['/*'][name], undefined, name));
  // A wildcard /assets/* rule would also send the year-long header with a missing file's 404.
  const mediaPaths = [
    '/media/product-film/v1/context-engine-film-720p.mp4',
    '/media/product-film/v1/context-engine-og-1200x630.png',
  ];
  assert.deepEqual(Object.keys(rules), [
    '/*',
    '/known-sessions.json',
    '/skill.md',
    '/agent-guide.md',
    '/.well-known/security.txt',
    ...mediaPaths,
  ]);
  assert.equal(rules['/known-sessions.json']['X-CE-Session-Directory'], 'v1');
  // security.txt is served as plain text and, like the guides, never cached for a year.
  assert.equal(rules['/.well-known/security.txt']['Content-Type'], 'text/plain; charset=utf-8');
  assert.equal(rules['/.well-known/security.txt']['Cache-Control'], undefined);
  for (const mediaPath of mediaPaths) {
    assert.ok(existsSync(resolve(rootDir, 'client/public', mediaPath.slice(1))));
    assert.equal(rules[mediaPath]['Cache-Control'], 'public, max-age=31536000, immutable');
    assert.equal(rules[mediaPath]['X-Content-Type-Options'], 'nosniff');
  }
  // Public files are copied unhashed, so none may be served from the /assets path.
  assert.equal(existsSync(resolve(rootDir, 'client/public/assets')), false);
});

test('client static headers serve the guide for AI agents as Markdown text', () => {
  const rules = readHeaderRules();

  assert.ok(existsSync(resolve(rootDir, 'client/public/agent-guide.md')));
  // Set on the address agents use and on the file it rewrites to, whichever path Netlify matches.
  for (const rulePath of ['/skill.md', '/agent-guide.md']) {
    assert.equal(rules[rulePath]['Content-Type'], 'text/markdown; charset=utf-8', rulePath);
    assert.equal(rules[rulePath]['X-Content-Type-Options'], 'nosniff', rulePath);
  }
});

test('client social preview image uses versioned media and retains the earlier square image', () => {
  const html = readText('client/index.html');
  const imageUrl = JSON.parse(readText('client/src/variables/publicSocialPreview.json')).image.url;
  assert.match(imageUrl, /^https:\/\/contextengine\.sh\/media\/product-film\/v\d+\//);

  assert.ok(html.includes(`<meta property="og:image" content="${imageUrl}" />`));
  assert.ok(html.includes(`<meta name="twitter:image" content="${imageUrl}" />`));
  assert.ok(existsSync(resolve(rootDir, 'client/public/context-engine-social-preview-square.png')));
});

test('public favicon family uses white circuit C artwork with alpha transparency', () => {
  const expectedHashes = {
    'client/public/favicon-16x16.png': '023aafa47101b75938a54d56d921da32830fb96ab91003f2a280de939d938686',
    'client/public/favicon-32x32.png': '7aa31ee9aad774777b35abfc23e2cb51a109dd18ff2406bf962c4c392e980baa',
    'client/public/apple-touch-icon.png': 'f870048b7ac0bb42887347bccbc1124a1aa3884dd41f18446978c07069438c67',
    'client/public/android-chrome-192x192.png': '52a79605c7f70613e5f6d3a947741c220f7cc492f945ca08d99ea13cb1ace861',
    'client/public/android-chrome-512x512.png': 'dfd774627a60aeb5100a53d7a0493116df16fa80415bf74b7a14952f5a879a30',
    'client/public/favicon.ico': '651d4d8693a205792ec5b8935cd42ef4db19ef9b546d28958f9497533a664c7e',
  };

  Object.entries(expectedHashes).forEach(([relativePath, expectedHash]) => {
    assert.equal(sha256(relativePath), expectedHash, relativePath);
  });

  Object.keys(expectedHashes)
    .filter((relativePath) => relativePath.endsWith('.png'))
    .forEach((relativePath) => {
      const png = readFileSync(resolve(rootDir, relativePath));

      assert.equal(png[24], 8, `${relativePath} should use 8-bit channels`);
      assert.equal(png[25], 6, `${relativePath} should use RGBA color`);
    });

  const ico = readFileSync(resolve(rootDir, 'client/public/favicon.ico'));
  assert.equal(ico.readUInt16LE(12), 32, 'favicon.ico should use 32-bit BGRA color');
});
