'use strict';

// electron-builder beforePack hook: always ship a freshly built, sandbox-ready AI-view preload,
// however the build was started (npm run dist:*, npx electron-builder, or the release workflow).
const fs = require('fs');
const path = require('path');
const { buildPreloads } = require('./build-preload');

// The Windows installer's license page shows the plain-language disclaimer above the GPL text.
function buildInstallerLicense() {
  const root = path.join(__dirname, '..');
  const disclaimer = fs.readFileSync(path.join(root, 'DISCLAIMER.md'), 'utf8')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*#]/g, '')
    .replace(/^- /gm, '  - ');
  const gpl = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8');
  const out = path.join(root, 'build', 'installer-license.txt');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, disclaimer.trim() + '\n\n' + '='.repeat(70) + '\n\n' + gpl);
}

module.exports = async function beforePack() {
  buildInstallerLicense();
  await buildPreloads();
};
