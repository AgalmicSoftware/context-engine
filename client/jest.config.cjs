const fs = require('fs');
const path = require('path');

const allowList = ['viem', 'ox', '@noble', '@scure'].join('|');
const nodeModulesPattern = `[/\\\\]node_modules[/\\\\](?!(${allowList})[/\\\\])`;
const oxNestedCjs = path.resolve(__dirname, 'node_modules', 'viem', 'node_modules', 'ox', '_cjs');
const oxCjsBase = fs.existsSync(oxNestedCjs)
  ? '<rootDir>/node_modules/viem/node_modules/ox/_cjs'
  : '<rootDir>/node_modules/ox/_cjs';
const oxScopedPrefixes = '(erc\\d{4}|tempo|trusted-setups|window)';
const babelJestOptions = {
  babelrc: false,
  configFile: false,
  presets: [
    ['@babel/preset-env', {
      modules: 'commonjs',
      targets: {
        node: 'current',
      },
    }],
    ['@babel/preset-react', {
      runtime: 'automatic',
    }],
    '@babel/preset-typescript',
  ],
};

module.exports = {
  roots: ['<rootDir>/src', '<rootDir>/../tests/root'],
  testEnvironment: 'jsdom',
  setupFiles: ['<rootDir>/scripts/jest/jsdomPolyfills.js'],
  setupFilesAfterEnv: ['<rootDir>/src/setupTests.ts'],
  modulePaths: ['<rootDir>/src', '<rootDir>/node_modules', '<rootDir>/../node_modules'],
  moduleFileExtensions: ['web.js', 'js', 'mjs', 'web.ts', 'ts', 'web.tsx', 'tsx', 'json', 'web.jsx', 'jsx', 'node'],
  testMatch: [
    '<rootDir>/src/**/__tests__/**/*.{js,jsx,ts,tsx}',
    '<rootDir>/src/**/*.{spec,test}.{js,jsx,ts,tsx}',
  ],
  transform: {
    '\\.worker-bundle\\.mjs$': '<rootDir>/../tests/helpers/releasedWorkerTransform.cjs',
    '^.+\\.(js|jsx|mjs|cjs|ts|tsx)$': ['babel-jest', babelJestOptions],
  },
  transformIgnorePatterns: [nodeModulesPattern],
  moduleNameMapper: {
    '^@ce-shared\/(.*)$': '<rootDir>/../shared/$1',
    '^.+\\.module\\.(css|sass|scss)$': 'identity-obj-proxy',
    '^.+\\.(css|sass|scss)$': 'identity-obj-proxy',
    '^.+\\.(bmp|gif|jpg|jpeg|png|svg|webp|avif|ico|mp4|webm|wav|mp3|m4a|aac|oga|txt|html)$':
      '<rootDir>/scripts/jest/fileMock.js',
    '^.+\\.sol\\?raw$': '<rootDir>/scripts/jest/fileMock.js',
    '^.+\\.json\\?url$': '<rootDir>/scripts/jest/fileMock.js',
    '^(\\.{1,2}/.+)\\.js$': '$1',
    '^(utilities/.+)\\.js$': '$1',
    '^viem$': '<rootDir>/node_modules/viem/_cjs/index.js',
    '^viem\\/(.*)$': '<rootDir>/node_modules/viem/_cjs/$1',
    '^ox$': `${oxCjsBase}/index.js`,
    '^ox\\/index\\.docs$': `${oxCjsBase}/index.docs.js`,
    [`^ox\\/${oxScopedPrefixes}$`]: `${oxCjsBase}/$1/index.js`,
    [`^ox\\/${oxScopedPrefixes}\\/(.*)$`]: `${oxCjsBase}/$1/$2.js`,
    '^ox\\/([A-Z].*)$': `${oxCjsBase}/core/$1.js`,
  },
  watchPathIgnorePatterns: ['<rootDir>/build', '<rootDir>/coverage'],
  // Jest's 5 s default leaves a test that takes 2 s on a developer's machine almost no room on a CI runner
  // twice as slow. A test that hangs still fails, after 15 s. A file with slower tests sets its own limit.
  testTimeout: 15000,
  resetMocks: false,
};
