import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import viteConfig, { resolveManualChunk } from '../client/vite.config.mjs';

test('bootstrap helpers do not inherit a chain vendor chunk', () => {
  assert.equal(resolveManualChunk('\0commonjsHelpers.js'), 'vendor-runtime');
  assert.equal(resolveManualChunk('\0vite/preload-helper'), 'vendor-runtime');
  assert.equal(
    resolveManualChunk('/repo/node_modules/@tanstack/react-query-persist-client/build/modern/index.js'),
    'vendor-react',
  );
  assert.equal(resolveManualChunk('/repo/src/components/App.tsx'), undefined);
});

test('WebKit can request the sign-in script again after a failed download and reload', () => {
  const login = 'assets/LoginAndSettingsModal-1234abcd.js';
  const vendor = 'assets/vendor-react-4567abcd.js';
  const resolve = viteConfig({ mode: 'production' }).build.modulePreload?.resolveDependencies;
  const preloads = (file) => {
    const deps = [file, vendor];
    return resolve?.(file, deps, { hostId: 'assets/AppShell.js', hostType: 'js' }) ?? deps;
  };
  assert.deepEqual(preloads(login), [vendor]);
  const other = 'assets/LoginFileDueModal-1234abcd.js';
  assert.deepEqual(preloads(other), [other, vendor]);
});

test('bignumber.js stays with the lazily loaded Arweave SDK', () => {
  assert.equal(resolveManualChunk('/repo/node_modules/bignumber.js/bignumber.mjs'), 'vendor-arweave');
});

test('QR code libraries stay out of the vendor-ui chunk that loads with AppShell', () => {
  assert.equal(resolveManualChunk('/repo/node_modules/qrcode.react/lib/esm/index.js'), 'vendor-qrcode');
  assert.equal(resolveManualChunk('/repo/node_modules/qrcode/lib/browser.js'), 'vendor-qrcode');
  assert.equal(resolveManualChunk('/repo/node_modules/dijkstrajs/dijkstra.js'), 'vendor-qrcode');
  assert.equal(resolveManualChunk('/repo/node_modules/reactstrap/dist/reactstrap.modern.js'), 'vendor-ui');
});

test('shared test IDs get their own chunk instead of growing the AppShell chunk', () => {
  assert.equal(resolveManualChunk('/repo/client/src/utilities/e2eTestIds.json'), 'e2e-test-ids');
  assert.equal(resolveManualChunk('/repo/client/src/utilities/e2eTestIds.ts'), undefined);
});

test('the QR reader stays out of vendor-misc, which every page preloads', () => {
  assert.equal(resolveManualChunk('/repo/node_modules/jsqr/dist/jsQR.js'), 'vendor-qr-reader');
  assert.equal(resolveManualChunk('/repo/node_modules/some-small-lib/index.js'), 'vendor-misc');
});

test('the atlas demo cases get their own chunk instead of filling DebateMap', () => {
  assert.equal(
    resolveManualChunk('/repo/client/src/variables/demo/loophole_historical_cases.json'),
    'demo-historical-cases',
  );
  assert.equal(resolveManualChunk('/repo/client/src/components/DebateMap/debateMapHistoricalData.ts'), undefined);
});

test('only passkey-only builds omit the unused crypto sign-in label from the emitted catalogue', () => {
  const path = fileURLToPath(new URL('../client/src/locales/fr.json', import.meta.url));
  const original = JSON.parse(readFileSync(path, 'utf8'));
  const unused = 'Open Crypto Login (RainbowKit)';
  assert.ok(original[unused]);
  const variable = 'REACT_APP_CE_ENABLE_METAMASK_CONNECTOR';
  const previous = process.env[variable];
  try {
    for (const enabled of [false, true]) {
      process.env[variable] = String(enabled);
      const plugin = viteConfig({ mode: 'production' })
        .plugins.flat()
        .find(({ name }) => name === 'ce-wallet-profile-bundle-guard');
      let emitted;
      const load = (id) =>
        plugin.load.call(
          {
            emitFile(asset) {
              emitted = asset;
              return 'catalogue';
            },
          },
          id,
        );
      assert.equal(load(path), null);
      assert.equal(load(path + '?raw'), null);
      const module = load(path + '?url');
      if (enabled) {
        assert.equal(module, null);
        assert.equal(emitted, undefined);
      } else {
        assert.match(module, /ROLLUP_FILE_URL_catalogue/);
        assert.equal(emitted.name, 'fr.json');
        const expected = { ...original };
        delete expected[unused];
        assert.deepEqual(JSON.parse(emitted.source), expected);
      }
    }
  } finally {
    if (previous === undefined) delete process.env[variable];
    else process.env[variable] = previous;
  }
});
