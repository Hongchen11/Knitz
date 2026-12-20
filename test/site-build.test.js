'use strict';

const { before, test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');

let fileRow;

before(async () => {
  ({ fileRow } = await import('../site/build.mjs'));
});

const sha256 = 'a'.repeat(64);
const asset = {
  name: 'Knitz-Setup-1.2.0.exe',
  browser_download_url: 'https://example.test/setup.exe',
  size: 1048576,
  sha256,
};

test('a checksum row offers a copy button with an accessible label', () => {
  const html = fileRow({ platform: 'Windows', note: 'Recommended', asset });
  assert.match(html, new RegExp(`<code>${sha256}</code>`));
  assert.match(html, /class="copy-hash"/);
  assert.match(html, new RegExp(`data-copy="${sha256}"`));
  assert.match(html, /aria-label="Copy SHA-256 checksum for Knitz-Setup-1\.2\.0\.exe"/);
});

test('a row without a checksum has no copy button', () => {
  const html = fileRow({ platform: 'Windows', note: 'Portable', asset: { ...asset, sha256: null } });
  assert.doesNotMatch(html, /copy-hash/);
});

test('the copy label escapes the asset name', () => {
  const html = fileRow({
    platform: 'Windows',
    note: '',
    asset: { ...asset, name: 'setup"<&>.exe' },
  });
  assert.match(html, /aria-label="Copy SHA-256 checksum for setup&quot;&lt;&amp;&gt;\.exe"/);
});

test('the header exposes an accessible mobile navigation toggle', () => {
  const html = readFileSync(join(__dirname, '..', 'site', 'index.html'), 'utf8');
  assert.match(
    html,
    /<button class="nav-toggle" id="nav-toggle" type="button" aria-expanded="false" aria-controls="primary-nav" aria-label="Open menu">/
  );
  assert.match(html, /<nav class="nav-links" id="primary-nav" aria-label="Main">/);
});

test('the mobile navigation closes on link clicks and Escape', () => {
  const js = readFileSync(join(__dirname, '..', 'site', 'main.js'), 'utf8');
  assert.match(js, /nav\.classList\.toggle\('is-open', open\)/);
  assert.match(js, /event\.key === 'Escape'/);
  assert.match(js, /setOpen\(false\);\n      toggle\.focus\(\);/);
});

test('the theme toggle exposes its pressed state', () => {
  const js = readFileSync(join(__dirname, '..', 'site', 'main.js'), 'utf8');
  assert.match(js, /button\.setAttribute\('aria-pressed', String\(current\(\) === 'dark'\)\)/);
});

test('the footer links back to the top', () => {
  const html = readFileSync(join(__dirname, '..', 'site', 'index.html'), 'utf8');
  assert.match(
    html,
    /<footer[\s\S]*<a class="back-to-top" href="#top">Back to top<\/a>[\s\S]*<\/footer>/
  );
});

test('--offline builds _site from package.json without the GitHub API', () => {
  const root = join(__dirname, '..');
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  // CI=1 makes the default build fail hard when the API is unreachable, so a
  // passing run here proves --offline never reaches for the network. The
  // bogus repository would 404 if it did.
  const out = execFileSync(process.execPath, ['site/build.mjs', '--offline'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, CI: '1', GITHUB_REPOSITORY: 'no-such-owner/no-such-repo' },
  });
  assert.match(out, /offline, no release data/);
  assert.ok(existsSync(join(root, '_site', 'index.html')));
  const release = JSON.parse(readFileSync(join(root, '_site', 'release.json'), 'utf8'));
  assert.equal(release.version, pkg.version);
  assert.equal(release.published_at, null);
  assert.deepEqual(release.files, []);
});

test('an unknown option fails with usage instead of building', () => {
  const root = join(__dirname, '..');
  assert.throws(
    () => execFileSync(process.execPath, ['site/build.mjs', '--offlien'], { cwd: root, encoding: 'utf8' }),
    /Unknown option --offlien\. Usage: node site\/build\.mjs \[--offline\]/
  );
});
test('anchored sections clear the sticky header', () => {
  const css = readFileSync(join(__dirname, '..', 'site', 'styles.css'), 'utf8');
  assert.match(css, /#features, #download, #whats-new, #help \{ scroll-margin-top: 84px; \}/);
});


test('the page exposes Open Graph and Twitter card metadata', () => {
  const html = readFileSync(join(__dirname, '..', 'site', 'index.html'), 'utf8');
  assert.match(html, /<meta property="og:type" content="website">/);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
  assert.match(html, /<meta name="twitter:title" content="Knitz">/);
  assert.match(html, /<meta name="twitter:description" content="[^"]+">/);
  assert.match(html, /<meta name="twitter:image" content="\{\{site_url\}\}\/images\/social-preview\.png">/);
  assert.match(html, /<meta property="og:image" content="\{\{site_url\}\}\/images\/social-preview\.png">/);
  assert.match(html, /<meta property="og:url" content="\{\{site_url\}\}\/">/);
});

test('the footer links to support email and security policy', () => {
  const html = readFileSync(join(__dirname, '..', 'site', 'index.html'), 'utf8');
  assert.match(html, /<footer[\s\S]*<a href="mailto:support@hubforge\.tech">Email support<\/a>[\s\S]*<\/footer>/);
  assert.match(html, /<footer[\s\S]*<a href="\{\{repo_url\}\}\/blob\/main\/SECURITY\.md">Security policy<\/a>[\s\S]*<\/footer>/);
});
