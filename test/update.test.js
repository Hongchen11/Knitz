'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  parseSemver,
  compareSemver,
  isNewerVersion,
  decodeHtmlEntities,
  normalizeReleaseNotes,
  pickReleaseAssetUrl,
  fetchLatestGithubRelease,
  formatCommitSubjectsAsNotes,
  checkSourceUpdate,
  updateSourceCheckout
} = require('../src/update-service');
const { AccountStore } = require('../src/store');

function git(repoPath, ...args) {
  return execFileSync('git', ['-C', repoPath, ...args], { stdio: 'pipe' }).toString().trim();
}

function initRepo(repoPath) {
  fs.mkdirSync(repoPath, { recursive: true });
  git(repoPath, 'init', '-b', 'main');
  git(repoPath, 'config', 'user.name', 'Knitz Test');
  git(repoPath, 'config', 'user.email', 'knitz-test@example.invalid');
}

test('source updater refuses dirty worktrees and non-main branches, summarizes incoming commits, and fast-forwards main', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'knitz-update-'));
  const remotePath = path.join(root, 'remote.git');
  const localPath = path.join(root, 'local');
  const contributorPath = path.join(root, 'contributor');

  try {
    fs.mkdirSync(remotePath, { recursive: true });
    git(remotePath, 'init', '--bare', '-b', 'main');
    initRepo(localPath);
    fs.writeFileSync(path.join(localPath, 'version.txt'), 'one\n');
    git(localPath, 'add', 'version.txt');
    git(localPath, 'commit', '-m', 'Initial commit');
    git(localPath, 'remote', 'add', 'origin', remotePath);
    git(localPath, 'push', '-u', 'origin', 'main');

    git(root, 'clone', remotePath, contributorPath);
    git(contributorPath, 'config', 'user.name', 'Knitz Test');
    git(contributorPath, 'config', 'user.email', 'knitz-test@example.invalid');
    fs.writeFileSync(path.join(contributorPath, 'version.txt'), 'two\n');
    git(contributorPath, 'commit', '-am', 'feat: show release notes prompt on update');
    fs.writeFileSync(path.join(contributorPath, 'version.txt'), 'three\n');
    git(contributorPath, 'commit', '-am', 'fix: prevent stale update state');
    git(contributorPath, 'push', 'origin', 'main');

    const available = await checkSourceUpdate(localPath);
    assert.deepEqual(available, { ok: true, available: true });

    const detailed = await checkSourceUpdate(localPath, { includeDetails: true });
    assert.equal(detailed.ok, true);
    assert.equal(detailed.available, true);
    assert.equal(detailed.commitCount, 2);
    assert.equal(detailed.targetCommit.length, 12);
    assert.match(detailed.releaseNotes, /### New Features/);
    assert.match(detailed.releaseNotes, /show release notes prompt on update/);
    assert.match(detailed.releaseNotes, /### Fixes & Patches/);
    assert.match(detailed.releaseNotes, /prevent stale update state/);

    fs.writeFileSync(path.join(localPath, 'uncommitted.txt'), 'keep me\n');
    const dirty = await updateSourceCheckout(localPath);
    assert.equal(dirty.ok, false);
    assert.match(dirty.error, /Commit or stash/);
    fs.unlinkSync(path.join(localPath, 'uncommitted.txt'));

    const updated = await updateSourceCheckout(localPath);
    assert.deepEqual(updated, {
      ok: true,
      updated: true,
      commit: git(localPath, 'rev-parse', 'HEAD').slice(0, 12)
    });
    assert.equal(fs.readFileSync(path.join(localPath, 'version.txt'), 'utf8').replace(/\r\n/g, '\n'), 'three\n');

    const upToDateDetailed = await checkSourceUpdate(localPath, { includeDetails: true });
    assert.equal(upToDateDetailed.ok, true);
    assert.equal(upToDateDetailed.available, false);
    assert.equal(upToDateDetailed.commitCount, 0);

    git(localPath, 'switch', '-c', 'feature');
    const featureBranch = await updateSourceCheckout(localPath);
    assert.equal(featureBranch.ok, false);
    assert.match(featureBranch.error, /only available on the main branch/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SemVer parsing and comparison handles v-prefixes, prereleases, and invalid tags', () => {
  assert.deepEqual(parseSemver('v1.2.3-beta.1+build.9'), {
    major: 1,
    minor: 2,
    patch: 3,
    prerelease: ['beta', '1']
  });
  assert.equal(parseSemver('not-a-version'), null);
  assert.equal(compareSemver('1.3.1', '1.3.0'), 1);
  assert.equal(compareSemver('v1.3.1', '1.3.1'), 0);
  assert.equal(compareSemver('1.3.1-beta.1', '1.3.1'), -1);
  assert.equal(compareSemver('1.3.1', '1.3.1-beta.1'), 1);
  assert.equal(compareSemver('1.3.1-beta.2', '1.3.1-beta.1'), 1);
  assert.equal(compareSemver('1.3.1-1', '1.3.1-alpha'), -1);
  assert.equal(compareSemver('1.3.1-alpha.1', '1.3.1-alpha'), 1);
  assert.equal(compareSemver('bad', '1.3.1'), null);
  assert.equal(isNewerVersion('v1.3.1', '1.3.0'), true);
  assert.equal(isNewerVersion('1.3.1', '1.3.1'), false);
  assert.equal(isNewerVersion('1.2.9', '1.3.0'), false);
});

test('normalizeReleaseNotes converts HTML & multi-release arrays, strips scripts and checksum boilerplate', () => {
  const html = [
    '<script>alert("xss")</script>',
    '<h2>New Features</h2>',
    '<ul><li><strong>Update modal:</strong> View changelogs via <code>#modal-app-update</code> &amp; update in place</li></ul>',
    '<h3>Fixes &amp; Patches</h3>',
    '<ul><li>Fixed <a href="https://github.com/hubforge-labs/Knitz/pull/70">focus ring (#70)</a></li></ul>',
    '<h2>Checksums</h2>',
    '<p>sha256: deadbeef</p>',
    '<p><strong>Full Changelog</strong>: https://github.com/hubforge-labs/Knitz/compare/v1.3.0...v1.3.1</p>'
  ].join('\n');

  const md = normalizeReleaseNotes(html);
  assert.doesNotMatch(md, /alert|script|Checksums|deadbeef|Full Changelog/i);
  assert.match(md, /## New Features/);
  assert.match(md, /\*\*Update modal:\*\*/);
  assert.match(md, /`#modal-app-update` & update in place/);
  assert.match(md, /### Fixes & Patches/);
  assert.match(md, /- Fixed focus ring \(#70\)/);

  const singleArr = normalizeReleaseNotes([{ version: '1.3.1', note: '### Fixes\n- Patched startup race' }]);
  assert.equal(singleArr, '### Fixes\n- Patched startup race');

  const multiArr = normalizeReleaseNotes([
    { version: '1.3.2', note: '### New Features\n- Added changelog prompt' },
    { version: 'v1.3.1', note: '### Fixes\n- Fixed tray icon' }
  ]);
  assert.match(multiArr, /## v1\.3\.2/);
  assert.match(multiArr, /## v1\.3\.1/);

  assert.equal(decodeHtmlEntities('A&#39;s &#x26; &#38; &quot;B&quot;'), 'A\'s & & "B"');
  assert.equal(normalizeReleaseNotes(null), '');
  assert.equal(normalizeReleaseNotes(42), '');
});

test('formatCommitSubjectsAsNotes groups feat, fix, and improvements cleanly', () => {
  const notes = formatCommitSubjectsAsNotes([
    'feat(ui): add in-app release notes dialog',
    'fix: guard null account during cooldown clear',
    'perf: speed up context search',
    'plain commit message'
  ].join('\n'), 6);
  assert.match(notes, /### New Features\n- add in-app release notes dialog/);
  assert.match(notes, /### Fixes & Patches\n- guard null account during cooldown clear/);
  assert.match(notes, /### Improvements & Other Changes\n- speed up context search\n- plain commit message/);
  assert.match(notes, /Plus 2 earlier commits/);
});

test('pickReleaseAssetUrl and fetchLatestGithubRelease choose safe platform downloads and parse releases', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  for (const key of ['nsis', 'portable', 'linux', 'mac']) {
    assert.match(pkg.build[key].artifactName, /\$\{version\}/, `build.${key}.artifactName includes \${version}`);
  }

  const assets = [
    { name: 'evil.exe', browser_download_url: 'https://evil.example/evil.exe' },
    { name: 'Knitz-Setup-1.3.1-win-x64.exe', browser_download_url: 'https://github.com/hubforge-labs/Knitz/releases/download/v1.3.1/Knitz-Setup-1.3.1-win-x64.exe' },
    { name: 'Knitz-Portable-1.3.1-win-x64.exe', browser_download_url: 'https://github.com/hubforge-labs/Knitz/releases/download/v1.3.1/Knitz-Portable-1.3.1-win-x64.exe' },
    { name: 'Knitz-1.3.1-linux-x86_64.AppImage', browser_download_url: 'https://github.com/hubforge-labs/Knitz/releases/download/v1.3.1/Knitz-1.3.1-linux-x86_64.AppImage' },
    { name: 'Knitz-1.3.1-linux-x64.tar.gz', browser_download_url: 'https://github.com/hubforge-labs/Knitz/releases/download/v1.3.1/Knitz-1.3.1-linux-x64.tar.gz' },
    { name: 'Knitz-1.3.1-mac-arm64.dmg', browser_download_url: 'https://github.com/hubforge-labs/Knitz/releases/download/v1.3.1/Knitz-1.3.1-mac-arm64.dmg' }
  ];

  assert.match(pickReleaseAssetUrl(assets, { platform: 'win32', isPortable: false }), /Setup-1\.3\.1-win-x64\.exe$/);
  assert.match(pickReleaseAssetUrl(assets, { platform: 'win32', isPortable: true }), /Portable-1\.3\.1-win-x64\.exe$/);
  assert.match(pickReleaseAssetUrl(assets, { platform: 'linux', isAppImage: true }), /1\.3\.1-linux-x86_64\.AppImage$/);
  assert.match(pickReleaseAssetUrl(assets, { platform: 'linux', isAppImage: false }), /1\.3\.1-linux-x64\.tar\.gz$/);
  assert.match(pickReleaseAssetUrl(assets, { platform: 'darwin' }), /1\.3\.1-mac-arm64\.dmg$/);
  assert.equal(pickReleaseAssetUrl([{ name: 'x.exe', browser_download_url: 'https://evil.example/x.exe' }], { platform: 'win32' }), null);

  const mockFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      tag_name: 'v1.3.1',
      name: 'v1.3.1 — In-App Update Prompt & Release Notes',
      published_at: '2026-12-20T13:00:00Z',
      draft: false,
      prerelease: false,
      html_url: 'https://github.com/hubforge-labs/Knitz/releases/tag/v1.3.1',
      body: '### Improvements\n- Added automatic update prompt\n\n### Installation\nDownload below.',
      assets
    })
  });

  const newer = await fetchLatestGithubRelease({
    currentVersion: '1.3.0',
    fetchImpl: /** @type {any} */ (mockFetch),
    platform: 'linux',
    isAppImage: false
  });
  assert.equal(newer.ok, true);
  assert.equal(newer.available, true);
  assert.equal(newer.version, '1.3.1');
  assert.match(newer.downloadUrl, /\.tar\.gz$/);
  assert.equal(newer.releaseNotes, '### Improvements\n- Added automatic update prompt');

  const same = await fetchLatestGithubRelease({
    currentVersion: '1.3.1',
    fetchImpl: /** @type {any} */ (mockFetch),
    platform: 'win32'
  });
  assert.equal(same.ok, true);
  assert.equal(same.available, false);

  const httpErr = await fetchLatestGithubRelease({
    currentVersion: '1.3.0',
    fetchImpl: /** @type {any} */ (async () => ({ ok: false, status: 503 }))
  });
  assert.equal(httpErr.ok, false);
  assert.match(httpErr.error, /503/);
});

test('UI & store contract: update prompt modal, release notes view, and skippedUpdateVersion preference are wired', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'index.html'), 'utf8');
  const renderer = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'renderer.js'), 'utf8');

  assert.match(html, /id="modal-app-update"/);
  assert.match(html, /id="app-update-notes"/);
  assert.match(html, /id="btn-app-update-confirm"/);
  assert.match(html, /id="btn-app-update-skip"/);
  assert.match(html, /id="btn-settings-check-updates"/);
  assert.match(renderer, /openModal\('modal-app-update'\)/);
  assert.match(renderer, /renderRichText\(notesMd\)/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knitz-store-upd-'));
  try {
    const store = new AccountStore(path.join(tmpDir, 'state.json'));
    assert.equal(store.state.preferences.skippedUpdateVersion, '');
    store.updatePreferences({ skippedUpdateVersion: '1.3.1' });
    assert.equal(store.state.preferences.skippedUpdateVersion, '1.3.1');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
