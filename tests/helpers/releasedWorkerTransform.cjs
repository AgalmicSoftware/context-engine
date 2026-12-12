'use strict';

// Pinned Workers are already bundled for the runtime. Translate just the module
// format for Jest, without running React and TypeScript presets on each release.
module.exports.process = (source, sourcefile) => {
  const { transformSync } = require('esbuild');
  const { code } = transformSync(source, { sourcefile, format: 'cjs', treeShaking: false });
  return { code };
};
