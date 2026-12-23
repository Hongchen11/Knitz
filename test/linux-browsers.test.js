'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  findLinuxBrowser,
  sandboxProfileRoot,
  sandboxAccountDirs,
  findProfilePids
} = require('../src/linux-browsers');

// snapNameFor and dataDirTag are not exported, so they are covered here
// through findLinuxBrowser (snap detection) and sandboxProfileRoot (the
// 10-hex-char tag at the end of the profile path).

const HOME = '/home/tester';

function deps(overrides = {}) {
  return {
    which: () => null,
    exists: () => false,
    readHead: () => '',
    home: HOME,
    ...overrides
  };
}

test('findLinuxBrowser returns a normal install with no sandbox', () => {
  const result = findLinuxBrowser(
    { id: 'chrome', linux: ['google-chrome'] },
    deps({ which: () => '/usr/bin/google-chrome' })
  );
  assert.deepEqual(result, { path: '/usr/bin/google-chrome', sandbox: null });
});

test('findLinuxBrowser prefers a normal install over an earlier snap hit', () => {
  const paths = { chromium: '/snap/bin/chromium', 'google-chrome': '/usr/bin/google-chrome' };
  const result = findLinuxBrowser(
    { id: 'chrome', linux: ['chromium', 'google-chrome'] },
    deps({
      which: (cmd) => paths[cmd] || null,
      exists: (p) => p === '/snap/bin/chromium'
    })
  );
  assert.deepEqual(result, { path: '/usr/bin/google-chrome', sandbox: null });
});

test('findLinuxBrowser detects a snap from a direct /snap/bin path', () => {
  const result = findLinuxBrowser(
    { id: 'chromium', linux: ['chromium'] },
    deps({
      which: () => '/snap/bin/chromium',
      exists: (p) => p === '/snap/bin/chromium'
    })
  );
  assert.deepEqual(result, {
    path: '/snap/bin/chromium',
    sandbox: { kind: 'snap', id: 'chromium' }
  });
});

test('findLinuxBrowser strips the dotted suffix from snap binary names', () => {
  const result = findLinuxBrowser(
    { id: 'firefox', linux: ['firefox'] },
    deps({
      which: () => '/snap/bin/firefox.firefox',
      exists: (p) => p === '/snap/bin/firefox'
    })
  );
  assert.deepEqual(result, {
    path: '/snap/bin/firefox',
    sandbox: { kind: 'snap', id: 'firefox' }
  });
});

test('findLinuxBrowser detects a snap behind a distro wrapper script', () => {
  const result = findLinuxBrowser(
    { id: 'chromium', linux: ['chromium-browser'] },
    deps({
      which: () => '/usr/bin/chromium-browser',
      readHead: () => '#!/bin/sh\nexec /snap/bin/chromium "$@"\n',
      exists: (p) => p === '/snap/bin/chromium'
    })
  );
  assert.deepEqual(result, {
    path: '/snap/bin/chromium',
    sandbox: { kind: 'snap', id: 'chromium' }
  });
});

test('findLinuxBrowser ignores a wrapper script when the snap is not installed', () => {
  // Ubuntu ships wrapper scripts even when the snap itself is missing;
  // with no real /snap/bin entry and no Flatpak export there is no browser.
  const result = findLinuxBrowser(
    { id: 'chromium', linux: ['chromium-browser'] },
    deps({
      which: () => '/usr/bin/chromium-browser',
      readHead: () => '#!/bin/sh\nexec /snap/bin/chromium "$@"\n',
      exists: () => false
    })
  );
  assert.equal(result, null);
});

test('findLinuxBrowser keeps the snap path which reported when exists checks miss it', () => {
  const result = findLinuxBrowser(
    { id: 'chromium', linux: ['chromium'] },
    deps({
      which: () => '/var/lib/snapd/snap/bin/chromium',
      exists: () => false
    })
  );
  assert.deepEqual(result, {
    path: '/var/lib/snapd/snap/bin/chromium',
    sandbox: { kind: 'snap', id: 'chromium' }
  });
});

test('findLinuxBrowser prefers snap over Flatpak', () => {
  const flatpakBin = `${HOME}/.local/share/flatpak/exports/bin/org.chromium.Chromium`;
  const result = findLinuxBrowser(
    { id: 'chromium', linux: ['chromium'] },
    deps({
      which: () => '/snap/bin/chromium',
      exists: (p) => p === '/snap/bin/chromium' || p === flatpakBin
    })
  );
  assert.deepEqual(result, {
    path: '/snap/bin/chromium',
    sandbox: { kind: 'snap', id: 'chromium' }
  });
});

test('findLinuxBrowser finds a per-user Flatpak export', () => {
  const flatpakBin = `${HOME}/.local/share/flatpak/exports/bin/com.google.Chrome`;
  const result = findLinuxBrowser(
    { id: 'chrome', linux: ['google-chrome'] },
    deps({ exists: (p) => p === flatpakBin })
  );
  assert.deepEqual(result, {
    path: flatpakBin,
    sandbox: { kind: 'flatpak', id: 'com.google.Chrome' }
  });
});

test('findLinuxBrowser falls back to the system Flatpak export dir', () => {
  const flatpakBin = '/var/lib/flatpak/exports/bin/com.brave.Browser';
  const result = findLinuxBrowser(
    { id: 'brave', linux: ['brave-browser'] },
    deps({ exists: (p) => p === flatpakBin })
  );
  assert.deepEqual(result, {
    path: flatpakBin,
    sandbox: { kind: 'flatpak', id: 'com.brave.Browser' }
  });
});

test('findLinuxBrowser returns null when nothing is installed', () => {
  assert.equal(findLinuxBrowser({ id: 'chrome', linux: ['google-chrome'] }, deps()), null);
  assert.equal(findLinuxBrowser({ id: 'unknown-browser', linux: [] }, deps()), null);
});

test('sandboxProfileRoot places snap profiles under ~/snap/<id>/common', () => {
  const root = sandboxProfileRoot(
    { kind: 'snap', id: 'chromium' },
    '/home/tester/.config/knitz',
    HOME
  );
  assert.match(root, /^\/home\/tester\/snap\/chromium\/common\/knitz-signin\/[0-9a-f]{10}$/);
});

test('sandboxProfileRoot places flatpak profiles under ~/.var/app/<id>', () => {
  const root = sandboxProfileRoot(
    { kind: 'flatpak', id: 'com.google.Chrome' },
    '/home/tester/.config/knitz',
    HOME
  );
  assert.match(
    root,
    /^\/home\/tester\/\.var\/app\/com\.google\.Chrome\/knitz-signin\/[0-9a-f]{10}$/
  );
});

test('sandboxProfileRoot tag is stable per data dir and differs across data dirs', () => {
  const sandbox = { kind: 'snap', id: 'chromium' };
  const a = sandboxProfileRoot(sandbox, '/data/one', HOME);
  const again = sandboxProfileRoot(sandbox, '/data/one', HOME);
  const b = sandboxProfileRoot(sandbox, '/data/two', HOME);
  assert.equal(a, again);
  assert.notEqual(a, b);
  // The same data dir keeps the same tag across sandbox kinds.
  const flatpak = sandboxProfileRoot({ kind: 'flatpak', id: 'org.chromium.Chromium' }, '/data/one', HOME);
  assert.equal(path.posix.basename(a), path.posix.basename(flatpak));
});

test('sandboxAccountDirs lists account folders under snap and flatpak roots', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'knitz-linux-browsers-'));
  try {
    const dataDir = '/data/knitz';
    const tag = path.posix.basename(
      sandboxProfileRoot({ kind: 'snap', id: 'chromium' }, dataDir, HOME)
    );
    const snapAcct = path.posix.join(home, 'snap', 'chromium', 'common', 'knitz-signin', tag, 'chromium', 'acct_7');
    const flatpakAcct = path.posix.join(home, '.var', 'app', 'com.google.Chrome', 'knitz-signin', tag, 'chrome', 'acct_7');
    fs.mkdirSync(snapAcct, { recursive: true });
    fs.mkdirSync(flatpakAcct, { recursive: true });

    const dirs = sandboxAccountDirs(7, dataDir, home).sort();
    assert.deepEqual(dirs, [flatpakAcct, snapAcct].sort());
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('sandboxAccountDirs returns an empty list when no sandbox roots exist', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'knitz-linux-browsers-'));
  try {
    assert.deepEqual(sandboxAccountDirs(1, '/data/knitz', home), []);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

function fakeProc(entries) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'knitz-proc-'));
  for (const [pid, comm, cmdline] of entries) {
    const dir = path.join(root, String(pid));
    fs.mkdirSync(dir);
    if (comm !== null) fs.writeFileSync(path.join(dir, 'comm'), `${comm}\n`);
    if (cmdline !== null) fs.writeFileSync(path.join(dir, 'cmdline'), cmdline);
  }
  return root;
}

test('findProfilePids returns main browser processes and filters launchers/helpers', () => {
  const profile = '/profiles/acct_1';
  const root = fakeProc([
    [101, 'chrome', `chrome\0--user-data-dir=${profile}\0`],
    [102, 'snap', `snap\0run\0chromium\0--user-data-dir=${profile}\0`],
    [103, 'flatpak', `flatpak\0run\0com.google.Chrome\0--user-data-dir=${profile}\0`],
    [104, 'bwrap', `bwrap\0--user-data-dir=${profile}\0`],
    [105, 'chrome', `chrome\0--type=renderer\0--user-data-dir=${profile}\0`],
    [106, 'chrome', 'chrome\0--user-data-dir=/profiles/acct_12\0'],
    [107, 'chrome', 'chrome\0--user-data-dir=/profiles/other\0'],
    [108, null, null],
    [110, 'firefox', `firefox\0-profile\0${profile}\0`]
  ]);
  try {
    assert.deepEqual(findProfilePids(profile, root).sort((x, y) => x - y), [101, 110]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('findProfilePids returns an empty list for a missing proc root', () => {
  assert.deepEqual(findProfilePids('/profiles/acct_1', '/nonexistent-proc-root'), []);
});
