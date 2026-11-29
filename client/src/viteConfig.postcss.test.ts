import type * as Fs from 'fs';
const fs: typeof Fs = require('fs');
const os: typeof import('os') = require('os');
const path: typeof import('path') = require('path');
const { execFileSync }: typeof import('node:child_process') = require('node:child_process');
let renderPostSocialPreviewHtml: (typeof import('../scripts/post-social-preview.mjs'))['renderPostSocialPreviewHtml'];
let writePostSocialPreviewHtml: (typeof import('../scripts/post-social-preview.mjs'))['writePostSocialPreviewHtml'];

describe('vite PostCSS compatibility', () => {
  const clientRoot = path.join(__dirname, '..');

  beforeAll(async () => {
    ({ renderPostSocialPreviewHtml, writePostSocialPreviewHtml } = await import('../scripts/post-social-preview.mjs'));
  });

  it('keeps the retired PurgeCSS config out of the Vite CSS module path', () => {
    const config = fs.readFileSync(path.join(clientRoot, 'vite.config.mjs'), 'utf8');
    const pkg = JSON.parse(fs.readFileSync(path.join(clientRoot, 'package.json'), 'utf8'));

    expect(config).toMatch(/postcss:\s*{\s*plugins:\s*\[\]\s*}/);
    expect(config).toMatch(/PurgeCSS/);
    expect(config).toMatch(/stripped CSS Module selectors/);
    expect(fs.existsSync(path.join(clientRoot, 'postcss.config.js'))).toBe(false);
    expect(pkg.dependencies['@fullhuman/postcss-purgecss']).toBeUndefined();
    expect(pkg.devDependencies['@fullhuman/postcss-purgecss']).toBeUndefined();
  });

  it('serves root posts Markdown as static assets', () => {
    const config = fs.readFileSync(path.join(clientRoot, 'vite.config.mjs'), 'utf8');

    expect(config).toMatch(/const postsDir = path\.resolve\(__dirname, '\.\.', 'posts'\);/);
    expect(config).toContain("'.md': 'text/markdown; charset=utf-8'");
    expect(config).toMatch(/name:\s*'ce-posts-assets-compatibility'/);
    expect(config).toMatch(/fs\.cpSync\(postsDir,[\s\S]*'posts'\)/);
    expect(config).toContain('writePostSocialPreviewHtml({ buildDir: outputDir, postsDir })');
  });

  it('keeps PUBLIC_URL on the process.env expression replaced by Vite', () => {
    const publicUrlSource = fs.readFileSync(path.join(clientRoot, 'src', 'utilities', 'ui', 'publicUrl.ts'), 'utf8');

    expect(publicUrlSource).toContain('const BUNDLED_PUBLIC_URL_PROCESS: ProcWithEnv = { env: process.env };');
    expect(publicUrlSource).toContain('proc: ProcWithEnv = BUNDLED_PUBLIC_URL_PROCESS');
    expect(publicUrlSource).not.toContain("typeof process !== 'undefined' ? process : undefined");
  });

  it('pre-bundles the shared CommonJS modules used during browser startup', () => {
    const config = fs.readFileSync(path.join(clientRoot, 'vite.config.mjs'), 'utf8');
    const cryptographySource = fs.readFileSync(
      path.join(clientRoot, 'src', 'utilities', 'crypto', 'cryptography.ts'),
      'utf8',
    );

    expect(config).toContain("'@ce-shared/crypto/groupPasswordDerivation.cjs'");
    expect(config).toContain("'@ce-shared/rpcDefaults.cjs'");
    expect(config).toContain("find: '@ce-shared'");
    expect(cryptographySource).toContain("from '@ce-shared/crypto/groupPasswordDerivation.cjs'");
    expect(fs.readFileSync(path.join(clientRoot, 'src', 'variables', 'rpcDefaults.ts'), 'utf8')).toContain(
      "from '@ce-shared/rpcDefaults.cjs'",
    );
  });

  it.each(['serve', 'build'])('resolves shared envelope dependencies from the client install during %s', (command) => {
    const resolved = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
      import { resolveConfig } from 'vite';
      import path from 'node:path';
      const config = await resolveConfig({}, process.argv[1]);
      const importer = path.resolve('../shared/encryption/envelopeV1Core.mjs');
      console.log(await config.createResolver()('ethers', importer));
    `,
        command,
      ],
      { cwd: clientRoot, encoding: 'utf8', timeout: 15000 },
    ).trim();
    const ethersDir = fs.realpathSync(path.join(clientRoot, 'node_modules', 'ethers'));

    expect(resolved.startsWith(`${ethersDir}${path.sep}`)).toBe(true);
  });

  it('writes crawler-facing post HTML with the header as a large social image', () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-post-social-preview-'));
    const buildDir = path.join(tempRoot, 'build');
    const postsDir = path.join(tempRoot, 'posts');
    const post = {
      slug: 'agent-village-wrapped-2026',
      title: 'Agent Village & "Wrapped"',
      summary: 'A personal-agent evaluation.',
      headerImage: {
        src: 'agent-village-wrapped/attachments/header.jpg',
        alt: 'Two illustrated robots read papers.',
      },
    };

    try {
      fs.mkdirSync(buildDir, { recursive: true });
      fs.mkdirSync(postsDir, { recursive: true });
      fs.writeFileSync(
        path.join(buildDir, 'index.html'),
        '<html><head><title>Context Engine</title><meta property="og:image" content="default.png" /></head></html>',
      );
      fs.writeFileSync(path.join(postsDir, 'manifest.json'), JSON.stringify({ posts: [post] }));

      const written = writePostSocialPreviewHtml({ buildDir, postsDir });
      const nestedHtmlPath = path.join(buildDir, 'posts', post.slug, 'index.html');
      const cleanUrlHtmlPath = path.join(buildDir, 'posts', `${post.slug}.html`);
      const html = fs.readFileSync(nestedHtmlPath, 'utf8');

      expect(written).toEqual([nestedHtmlPath, cleanUrlHtmlPath]);
      expect(fs.readFileSync(cleanUrlHtmlPath, 'utf8')).toBe(html);
      expect(html).toContain('<title>Agent Village &amp; &quot;Wrapped&quot;</title>');
      expect(html).toContain('property="og:type" content="article"');
      expect(html).toContain('name="twitter:card" content="summary_large_image"');
      expect(html).toContain(
        'property="og:image" content="https://contextengine.sh/posts/agent-village-wrapped/attachments/header.jpg"',
      );
      expect(html).toContain('rel="canonical" href="https://contextengine.sh/posts/agent-village-wrapped-2026"');
      expect(() => renderPostSocialPreviewHtml('<html><head></head></html>', { ...post, slug: '../private' })).toThrow(
        'Unsafe post slug',
      );
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
