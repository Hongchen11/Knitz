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
  classifyUpdateImpact,
  shouldAutoPromptUpdate,
  decodeHtmlEntities,
  sanitizeReleaseName,
  normalizeReleaseNotes,
  extractCuratedReleaseNotes,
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

test('source updater refuses dirty worktrees and non-main branches, summarizes incoming changes in plain language, and fast-forwards main', async () => {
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
    git(contributorPath, 'commit', '-am', 'feat(updates): show release notes prompt on update');
    fs.writeFileSync(path.join(contributorPath, 'version.txt'), 'three\n');
    git(contributorPath, 'commit', '-am', 'fix: prevent stale update state');
    fs.writeFileSync(path.join(contributorPath, 'version.txt'), 'four\n');
    git(contributorPath, 'commit', '-am', 'ci: stop uploading builder-debug.yml to releases');
    git(contributorPath, 'push', 'origin', 'main');

    const available = await checkSourceUpdate(localPath);
    assert.deepEqual(available, { ok: true, available: true });

    const detailed = await checkSourceUpdate(localPath, { includeDetails: true });
    assert.equal(detailed.ok, true);
    assert.equal(detailed.available, true);
    assert.equal(detailed.commitCount, 3);
    assert.equal(detailed.targetCommit.length, 12);
    assert.match(detailed.releaseNotes, /### What's New/);
    assert.match(detailed.releaseNotes, /\*\*App Updates:\*\* Now shows update summary window on update\./);
    assert.match(detailed.releaseNotes, /### Bug Fixes/);
    assert.match(detailed.releaseNotes, /Prevented stale update state\./);
    assert.doesNotMatch(detailed.releaseNotes, /builder-debug\.yml|\bfeat\(|\bfix:|\bci:/i);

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
    assert.equal(fs.readFileSync(path.join(localPath, 'version.txt'), 'utf8').replace(/\r\n/g, '\n'), 'four\n');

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

test('source updater prefers curated user-facing notes from docs/WHATS-NEW.md and detects bumped version', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'knitz-curated-'));
  const remotePath = path.join(root, 'remote.git');
  const localPath = path.join(root, 'local');
  const contributorPath = path.join(root, 'contributor');

  try {
    fs.mkdirSync(remotePath, { recursive: true });
    git(remotePath, 'init', '--bare', '-b', 'main');
    initRepo(localPath);
    fs.writeFileSync(path.join(localPath, 'package.json'), JSON.stringify({ name: 'knitz', version: '1.3.1' }, null, 2));
    fs.mkdirSync(path.join(localPath, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(localPath, 'docs', 'WHATS-NEW.md'), '# What\'s New\n\n## v1.3.1\n\n### What\'s New\n- Built-in updates.\n');
    git(localPath, 'add', '.');
    git(localPath, 'commit', '-m', 'chore: initial 1.3.1');
    git(localPath, 'remote', 'add', 'origin', remotePath);
    git(localPath, 'push', '-u', 'origin', 'main');

    git(root, 'clone', remotePath, contributorPath);
    git(contributorPath, 'config', 'user.name', 'Knitz Test');
    git(contributorPath, 'config', 'user.email', 'knitz-test@example.invalid');
    fs.writeFileSync(path.join(contributorPath, 'package.json'), JSON.stringify({ name: 'knitz', version: '1.3.2' }, null, 2));
    fs.writeFileSync(
      path.join(contributorPath, 'docs', 'WHATS-NEW.md'),
      [
        '# What\'s New',
        '',
        '## v1.3.2',
        '',
        'Your active project now stays open while checking your accounts.',
        '',
        '### Bug Fixes',
        '- **Projects:** AI replies are now saved reliably while working in a project.',
        '',
        '## v1.3.1',
        '',
        '### What\'s New',
        '- Built-in updates.'
      ].join('\n')
    );
    git(contributorPath, 'commit', '-am', 'fix(projects): restore SSE capture via postMessage and bump to 1.3.2 (#101)');
    git(contributorPath, 'push', 'origin', 'main');

    const detailed = await checkSourceUpdate(localPath, { includeDetails: true });
    assert.equal(detailed.ok, true);
    assert.equal(detailed.available, true);
    assert.equal(detailed.targetVersion, '1.3.2');
    assert.match(detailed.releaseNotes, /Your active project now stays open/);
    assert.match(detailed.releaseNotes, /AI replies are now saved reliably/);
    assert.doesNotMatch(detailed.releaseNotes, /SSE|postMessage|Built-in updates/);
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

test('normalizeReleaseNotes strips GitHub PR boilerplate, translates commit messages, and preserves human-written notes', () => {
  const html = [
    '<script>alert("xss")</script>',
    '<h2>New Features</h2>',
    '<ul><li><strong>Update window:</strong> See what changed &amp; update right inside the app</li></ul>',
    '<h3>Fixes &amp; Patches</h3>',
    '<ul><li>Fixed <a href="https://github.com/hubforge-labs/Knitz/pull/70">focus ring (#70)</a></li></ul>',
    '<h2>Checksums</h2>',
    '<p>sha256: deadbeef</p>',
    '<details><summary>Technical Details</summary><p>Internal SHA info</p></details>',
    '<p><strong>Full Changelog</strong>: https://github.com/hubforge-labs/Knitz/compare/v1.3.0...v1.3.1</p>'
  ].join('\n');

  const md = normalizeReleaseNotes(html);
  assert.doesNotMatch(md, /alert|script|Checksums|deadbeef|Full Changelog|Technical Details|\(#70\)/i);
  assert.match(md, /## What's New/);
  assert.match(md, /\*\*Update window:\*\*/);
  assert.match(md, /See what changed & update right inside the app/);
  assert.match(md, /### Bug Fixes/);
  assert.match(md, /- Fixed focus ring$/m);

  // GitHub auto-generated release notes with commit prefixes, PR URLs, bots, and internal chores
  const ghAuto = [
    '## What\'s Changed',
    '### New Features',
    '* feat(updates): add in-app update prompt with release notes and bump to 1.3.1 by @Huerte in https://github.com/hubforge-labs/Knitz/pull/100',
    '### Fixes & Patches',
    '* fix(projects): restore SSE capture via postMessage, keep project active on Accounts tab, and bump to 1.3.2 by @Huerte in https://github.com/hubforge-labs/Knitz/pull/101',
    '### Other Changes',
    '* chore(build): include version number in installer artifact filenames by @Huerte in https://github.com/hubforge-labs/Knitz/pull/102',
    '* ci: stop uploading builder-debug.yml to releases by @Huerte in https://github.com/hubforge-labs/Knitz/pull/95',
    '* chore: update contributors list [skip ci] by @github-actions[bot] in https://github.com/hubforge-labs/Knitz/pull/97',
    '',
    '## New Contributors',
    '* @someone made their first contribution in https://github.com/hubforge-labs/Knitz/pull/99',
    '',
    '**Full Changelog**: https://github.com/hubforge-labs/Knitz/compare/v1.3.0...v1.3.2'
  ].join('\n');

  const cleanedGh = normalizeReleaseNotes(ghAuto);
  assert.match(cleanedGh, /### What's New/);
  assert.match(cleanedGh, /\*\*App Updates:\*\* Added an in-app update window/);
  assert.match(cleanedGh, /### Bug Fixes/);
  assert.match(cleanedGh, /\*\*Projects:\*\* Fixed saving live AI responses reliably/);
  assert.match(cleanedGh, /kept project active on Accounts tab/i);
  assert.doesNotMatch(
    cleanedGh,
    /feat\(|fix\(|chore\(|ci:|SSE|postMessage|@Huerte|github\.com|pull\/|bump to|artifact filenames|builder-debug|contributors|Full Changelog|What's Changed/i
  );

  // Human summary above auto-generated What's Changed keeps only the human summary
  const hybrid = [
    'This update makes switching between Projects and Accounts smooth and reliable.',
    '',
    '### Bug Fixes',
    '- Your active project now stays open when checking Accounts.',
    '',
    '## What\'s Changed',
    '* fix(projects): restore SSE capture via postMessage by @Huerte in https://github.com/hubforge-labs/Knitz/pull/101'
  ].join('\n');
  const cleanedHybrid = normalizeReleaseNotes(hybrid);
  assert.match(cleanedHybrid, /Your active project now stays open/);
  assert.doesNotMatch(cleanedHybrid, /SSE|postMessage|@Huerte/);

  // Explicit user-notes marker extracts only the curated user section
  const marked = [
    '<!-- user-notes:start -->',
    '### What\'s New',
    '- Easier one-click updates right inside Knitz.',
    '<!-- user-notes:end -->',
    '## What\'s Changed',
    '* chore: bump version to 1.3.2 by @Huerte in https://github.com/hubforge-labs/Knitz/pull/105'
  ].join('\n');
  assert.equal(normalizeReleaseNotes(marked), '### What\'s New\n- Easier one-click updates right inside Knitz.');

  // Internal-only release falls back to friendly maintenance summary
  const internalOnly = [
    '## What\'s Changed',
    '* ci: stop uploading builder-debug.yml to releases by @Huerte in https://github.com/hubforge-labs/Knitz/pull/95',
    '* chore(types): check safe-json helper by @Huerte in https://github.com/hubforge-labs/Knitz/pull/93'
  ].join('\n');
  const cleanedInternal = normalizeReleaseNotes(internalOnly);
  assert.match(cleanedInternal, /### Reliability & Maintenance/);
  assert.doesNotMatch(cleanedInternal, /builder-debug|safe-json|chore|ci:/i);

  const singleArr = normalizeReleaseNotes([{ version: '1.3.1', note: '### Fixes\n- Patched startup timing issue' }]);
  assert.equal(singleArr, '### Bug Fixes\n- Patched startup timing issue');

  const multiArr = normalizeReleaseNotes([
    { version: '1.3.2', note: '### What\'s New\n- Added update summary window' },
    { version: 'v1.3.1', note: '### Bug Fixes\n- Fixed tray icon' }
  ]);
  assert.match(multiArr, /## v1\.3\.2/);
  assert.match(multiArr, /## v1\.3\.1/);

  assert.equal(decodeHtmlEntities('A&#39;s &#x26; &#38; &quot;B&quot;'), 'A\'s & & "B"');
  assert.equal(normalizeReleaseNotes(null), '');
  assert.equal(normalizeReleaseNotes(42), '');
});

test('formatCommitSubjectsAsNotes filters developer chores and writes plain-English user notes', () => {
  const notes = formatCommitSubjectsAsNotes([
    'feat(ui): add in-app release notes dialog',
    'fix: guard null account during cooldown clear',
    'perf: speed up context search',
    'chore(build): include version number in installer artifact filenames',
    'ci: open PR for contributor updates instead of pushing to main',
    'docs(site): add support@hubforge.tech contact links and SECURITY.md',
    'fix(projects): restore SSE capture via postMessage, keep project active on Accounts tab, and bump to 1.3.2 (#101)'
  ].join('\n'), 10);

  assert.match(notes, /### What's New/);
  assert.match(notes, /\*\*Interface:\*\* Added in-app update summary dialog\./);
  assert.match(notes, /### Improvements/);
  assert.match(notes, /Sped up context search\./);
  assert.match(notes, /### Bug Fixes/);
  assert.match(notes, /Prevented an error with missing account during resetting an account wait timer\./);
  assert.match(notes, /\*\*Projects:\*\* Fixed saving live AI responses reliably and kept project active on Accounts tab\./);
  assert.match(notes, /behind-the-scenes improvements and fixes/);
  assert.doesNotMatch(notes, /commits?|chore|artifact filenames|SECURITY\.md|SSE|postMessage|bump to|#101|\bci:/i);
});

test('sanitizeReleaseName and extractCuratedReleaseNotes handle docs/WHATS-NEW.md cleanly', () => {
  assert.equal(sanitizeReleaseName('v1.3.1 — Smoother Updates', '1.3.1'), 'Smoother Updates');
  assert.equal(sanitizeReleaseName('v1.3.2', '1.3.2'), '');
  assert.equal(sanitizeReleaseName('fix(projects): restore SSE capture (#101)', '1.3.2'), '');
  assert.equal(sanitizeReleaseName('3 new commits on main', ''), '');

  const whatsNewPath = path.join(__dirname, '..', 'docs', 'WHATS-NEW.md');
  const whatsNewMd = fs.readFileSync(whatsNewPath, 'utf8');
  const for132 = extractCuratedReleaseNotes(whatsNewMd, { fromVersion: '1.3.1', toVersion: '1.3.2' });
  assert.match(for132, /Projects/);
  assert.doesNotMatch(for132, /Built-in update window|SSE|postMessage/);

  const multi = extractCuratedReleaseNotes(whatsNewMd, { fromVersion: '1.3.0', toVersion: '1.3.2' });
  assert.match(multi, /## v1\.3\.2/);
  assert.match(multi, /## v1\.3\.1/);
  assert.doesNotMatch(multi, /## v1\.3\.0/);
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
      name: 'v1.3.1 — Built-In Update Window',
      published_at: '2026-12-20T13:00:00Z',
      draft: false,
      prerelease: false,
      html_url: 'https://github.com/hubforge-labs/Knitz/releases/tag/v1.3.1',
      body: '### Improvements\n- Added automatic update window\n\n### Installation\nDownload below.',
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
  assert.equal(newer.releaseName, 'Built-In Update Window');
  assert.match(newer.downloadUrl, /\.tar\.gz$/);
  assert.equal(newer.releaseNotes, '### Improvements\n- Added automatic update window');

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

test('UI & store contract: update modal uses non-technical user-first copy and hides Git/GitHub jargon', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'index.html'), 'utf8');
  const renderer = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'renderer.js'), 'utf8');
  const mainJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');

  assert.match(html, /id="modal-app-update"/);
  assert.match(html, /id="app-update-notes"/);
  assert.match(html, /id="app-update-summary"/);
  assert.match(html, /id="btn-app-update-confirm"/);
  assert.match(html, /id="btn-app-update-skip"/);
  assert.match(html, /id="btn-settings-check-updates"/);
  assert.match(renderer, /openModal\('modal-app-update'\)/);
  assert.match(renderer, /renderRichText\(notesMd\)/);

  // Ensure Git / GitHub technical jargon does not appear in the update modal UI
  const modalHtmlMatch = /id="modal-app-update"[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/.exec(html);
  assert.ok(modalHtmlMatch, 'modal-app-update markup found');
  assert.doesNotMatch(modalHtmlMatch[0], /\b(?:github|changelog|commit|commits|patches|main branch)\b/i);
  assert.doesNotMatch(renderer, /Fast-forwards your local main branch|complete GitHub changelog|re-download from GitHub/i);
  assert.doesNotMatch(mainJs, /new commit\$\{|commits\/main|main@\$\{/);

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

test('update lifecycle: minor/patch updates stay silent while minor/major releases may prompt', () => {
  assert.equal(classifyUpdateImpact('2.1.0', '2.1.1'), 'patch');
  assert.equal(classifyUpdateImpact('2.1.0', '2.1.0'), 'patch');
  assert.equal(classifyUpdateImpact('2.1.0', null), 'patch');
  assert.equal(classifyUpdateImpact('2.1.0', '2.2.0'), 'minor');
  assert.equal(classifyUpdateImpact('2.1.0', '3.0.0'), 'major');
  assert.equal(classifyUpdateImpact('2.1.0', '2.0.9'), 'none');

  assert.equal(shouldAutoPromptUpdate({
    available: true,
    skipped: false,
    state: 'downloaded',
    currentVersion: '2.1.0',
    version: '2.1.1',
    updateImpact: 'patch',
    isSilentPatch: true
  }), false);

  assert.equal(shouldAutoPromptUpdate({
    available: true,
    skipped: false,
    state: 'downloaded',
    currentVersion: '2.1.0',
    version: '2.2.0',
    updateImpact: 'minor',
    isSilentPatch: false
  }), true);

  assert.equal(shouldAutoPromptUpdate({
    available: true,
    skipped: true,
    state: 'downloaded',
    currentVersion: '2.1.0',
    version: '3.0.0',
    updateImpact: 'major',
    isSilentPatch: false
  }), false);
});
