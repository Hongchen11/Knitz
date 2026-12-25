'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');

// src/browsers.js takes no dependency-injection options (only an optional
// platform argument on the default-browser helpers), so these tests fake the
// machine around it instead:
//   - ./linux-browsers is replaced in the require cache before browsers.js
//     is loaded, so no real `which`/snap/flatpak probing happens;
//   - child_process.execFileSync is patched before loading, because
//     browsers.js destructures it at require time (this fakes the Windows
//     registry `reg query` and Linux `xdg-settings` calls);
//   - fs.existsSync, os.homedir, process.platform and the Windows path
//     environment variables are patched for the duration of each test,
//     because browsers.js reads those at call time.
// Everything is restored afterwards, and each scenario loads a fresh copy of
// the module so its 60-second installed-browser cache never leaks between
// tests. That keeps the suite deterministic on any host OS: it never touches
// a real registry, xdg-settings, or browser install directory.

const BROWSERS_PATH = require.resolve('../src/browsers.js');
const LINUX_BROWSERS_PATH = require.resolve('../src/linux-browsers.js');

const WIN_ENV = {
  PROGRAMFILES: 'C:\\Program Files',
  'PROGRAMFILES(X86)': 'C:\\Program Files (x86)',
  LOCALAPPDATA: 'C:\\Users\\tester\\AppData\\Local'
};
const CHROME_WIN = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const CHROME_WIN_X86 = 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe';
const EDGE_WIN_X86 = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const CHROME_MAC = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FIREFOX_MAC = '/Applications/Firefox.app/Contents/MacOS/firefox';

// The real globals, captured once before any test fakes them. Restoring from a
// snapshot taken inside loadBrowsers would restore the previous test's fakes
// instead, because the second load in a file runs before the first test's
// t.after has put the real values back.
const REAL = {
  existsSync: fs.existsSync,
  homedir: os.homedir,
  execFileSync: childProcess.execFileSync,
  platform: Object.getOwnPropertyDescriptor(process, 'platform'),
  env: new Map(Object.entries(process.env)),
  linuxCache: require.cache[LINUX_BROWSERS_PATH]
};


/**
 * Load a fresh copy of src/browsers.js against a fake machine.
 *
 * scenario:
 *   platform   process.platform to fake (default 'linux')
 *   linuxHits  { browserId: { path, sandbox } } for findLinuxBrowser
 *   linuxFn    (def, state) => hit | null, overrides linuxHits (may throw)
 *   exists     array of paths fs.existsSync reports, or (path, state) => bool;
 *              linux hit paths are added automatically
 *   xdg        stdout for `xdg-settings get default-web-browser`
 *              (null/undefined: the command fails)
 *   progId     Windows ProgId string, or (registryKey, state) => string | null
 *              (null/undefined: the registry query fails)
 *   exec       (cmd, args, state) => stdout, overrides xdg/progId handling
 *   env        environment overrides; a null value deletes the variable
 *   home       os.homedir() result
 *
 * Returns { mod, state }; state is mutable so a test can change the fake
 * machine mid-scenario (default browser changed, browser uninstalled, ...).
 */
function loadBrowsers(t, scenario = {}) {
  const state = {
    linuxHits: scenario.linuxHits || {},
    xdg: scenario.xdg,
    progId: scenario.progId,
    existsSet: new Set([
      ...(Array.isArray(scenario.exists) ? scenario.exists : []),
      ...Object.values(scenario.linuxHits || {}).map((hit) => hit.path)
    ]),
    execCalls: [],
    linuxCalls: []
  };


  fs.existsSync = typeof scenario.exists === 'function'
    ? (p) => scenario.exists(p, state)
    : (p) => state.existsSet.has(p);
  os.homedir = () => scenario.home || '/home/tester';
  Object.defineProperty(process, 'platform', {
    ...REAL.platform,
    value: scenario.platform || 'linux'
  });
  const envNames = [...Object.keys(WIN_ENV), ...Object.keys(scenario.env || {})];
  for (const [name, value] of Object.entries(scenario.env || {})) {
    if (value === null) delete process.env[name];
    else process.env[name] = value;
  }

  childProcess.execFileSync = (cmd, args) => {
    state.execCalls.push([cmd, args]);
    if (scenario.exec) return scenario.exec(cmd, args, state);
    if (cmd === 'xdg-settings') {
      if (state.xdg == null) throw new Error('xdg-settings: no default browser');
      return state.xdg;
    }
    if (cmd === 'reg') {
      const progId = typeof state.progId === 'function'
        ? state.progId(args[1], state)
        : state.progId;
      if (!progId) throw new Error('reg: key not found');
      return `\r\n    ProgId    REG_SZ    ${progId}\r\n`;
    }
    throw new Error(`unexpected command: ${cmd}`);
  };

  require.cache[LINUX_BROWSERS_PATH] = {
    id: LINUX_BROWSERS_PATH,
    filename: LINUX_BROWSERS_PATH,
    loaded: true,
    exports: {
      findLinuxBrowser(def) {
        state.linuxCalls.push(def.id);
        if (scenario.linuxFn) return scenario.linuxFn(def, state);
        const hit = state.linuxHits[def.id];
        return hit ? { ...hit } : null;
      }
    }
  };
  delete require.cache[BROWSERS_PATH];

  let mod;
  try {
    mod = require(BROWSERS_PATH);
  } finally {
    // browsers.js captured the fake execFileSync by destructuring, so the
    // real one can go back immediately.
    childProcess.execFileSync = REAL.execFileSync;
  }

  t.after(() => {
    fs.existsSync = REAL.existsSync;
    os.homedir = REAL.homedir;
    Object.defineProperty(process, 'platform', REAL.platform);
    for (const name of envNames) {
      const value = REAL.env.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    delete require.cache[BROWSERS_PATH];
    if (REAL.linuxCache) require.cache[LINUX_BROWSERS_PATH] = REAL.linuxCache;
    else delete require.cache[LINUX_BROWSERS_PATH];
  });

  return { mod, state };
}

// A common Linux machine: Chrome and Firefox installed, Firefox is default.
function linuxChromeFirefox(t, overrides = {}) {
  return loadBrowsers(t, {
    platform: 'linux',
    xdg: 'firefox.desktop\n',
    linuxHits: {
      chrome: { path: '/usr/bin/google-chrome', sandbox: null },
      firefox: { path: '/usr/bin/firefox', sandbox: null }
    },
    ...overrides
  });
}

test('BROWSER_DEFS lists the six supported browsers with unique ids', (t) => {
  const { mod } = loadBrowsers(t);
  const ids = mod.BROWSER_DEFS.map((def) => def.id);
  assert.deepEqual(ids, ['chrome', 'edge', 'brave', 'vivaldi', 'chromium', 'firefox']);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(
    Object.fromEntries(mod.BROWSER_DEFS.map((def) => [def.id, def.name])),
    {
      chrome: 'Google Chrome',
      edge: 'Microsoft Edge',
      brave: 'Brave',
      vivaldi: 'Vivaldi',
      chromium: 'Chromium',
      firefox: 'Firefox'
    }
  );
});

test('every BROWSER_DEFS entry has an engine and candidates for all three platforms', (t) => {
  const { mod } = loadBrowsers(t);
  for (const def of mod.BROWSER_DEFS) {
    assert.equal(def.engine, def.id === 'firefox' ? 'firefox' : 'chromium', def.id);
    for (const platform of ['win', 'mac', 'linux']) {
      assert.ok(Array.isArray(def[platform]) && def[platform].length > 0, `${def.id}.${platform}`);
      for (const candidate of def[platform]) {
        assert.equal(typeof candidate, 'string', `${def.id}.${platform}`);
        assert.ok(candidate.length > 0, `${def.id}.${platform}`);
      }
      // No candidate is listed twice for the same browser/platform.
      assert.equal(new Set(def[platform]).size, def[platform].length, `${def.id}.${platform}`);
    }
    assert.ok(def.win.every((p) => p.toLowerCase().endsWith('.exe')), `${def.id}.win`);
    assert.ok(def.mac.every((p) => p.startsWith('/Applications/')), `${def.id}.mac`);
    // Linux candidates are bare command names for `which`, not paths.
    assert.ok(def.linux.every((cmd) => !/[\s/\\]/.test(cmd)), `${def.id}.linux`);
  }
  // Linux command names do not collide between browsers, so a `which` hit
  // can only ever belong to one definition.
  const linuxCommands = mod.BROWSER_DEFS.flatMap((def) => def.linux);
  assert.equal(new Set(linuxCommands).size, linuxCommands.length);
});

for (const [xdg, expected] of [
  ['google-chrome.desktop\n', 'chrome'],
  ['microsoft-edge.desktop\n', 'edge'],
  ['brave-browser.desktop\n', 'brave'],
  ['vivaldi-stable.desktop\n', 'vivaldi'],
  ['chromium-browser.desktop\n', 'chromium'],
  ['firefox.desktop\n', 'firefox']
]) {
  test(`detectDefaultBrowserId maps xdg-settings "${xdg.trim()}" to ${expected}`, (t) => {
    const { mod } = loadBrowsers(t, { platform: 'linux', xdg });
    assert.equal(mod.detectDefaultBrowserId('linux'), expected);
  });
}

test('detectDefaultBrowserId does not mistake Chromium for Chrome', (t) => {
  // "chromium" contains neither the plain "chrome" answer the guard protects
  // against, and a desktop file naming both must still resolve to Chromium
  // only when Chrome itself is absent.
  const { mod } = loadBrowsers(t, { platform: 'linux', xdg: 'org.chromium.Chromium.desktop\n' });
  assert.equal(mod.detectDefaultBrowserId('linux'), 'chromium');
});

test('detectDefaultBrowserId returns null for an unknown or unreadable Linux default', (t) => {
  const unknown = loadBrowsers(t, { platform: 'linux', xdg: 'opera.desktop\n' });
  assert.equal(unknown.mod.detectDefaultBrowserId('linux'), null);

  const failing = loadBrowsers(t, { platform: 'linux', xdg: null });
  assert.equal(failing.mod.detectDefaultBrowserId('linux'), null);
});

test('detectDefaultBrowserId returns null on platforms without a reader', (t) => {
  const { mod, state } = loadBrowsers(t, { platform: 'darwin' });
  assert.equal(mod.detectDefaultBrowserId('darwin'), null);
  assert.equal(mod.detectDefaultBrowserId('freebsd'), null);
  assert.deepEqual(state.execCalls, []);
});

test('detectDefaultBrowser names the Linux default and reports unknown as nulls', (t) => {
  const known = loadBrowsers(t, { platform: 'linux', xdg: 'firefox.desktop\n' });
  assert.deepEqual(known.mod.detectDefaultBrowser('linux'), { id: 'firefox', name: 'Firefox' });

  const unknown = loadBrowsers(t, { platform: 'linux', xdg: 'opera.desktop\n' });
  assert.deepEqual(unknown.mod.detectDefaultBrowser('linux'), { id: null, name: null });

  const mac = loadBrowsers(t, { platform: 'darwin' });
  assert.deepEqual(mac.mod.detectDefaultBrowser('darwin'), { id: null, name: null });
});

for (const [progId, expected] of [
  ['ChromeHTML', { id: 'chrome', name: 'Google Chrome' }],
  ['ChromeSSHTM', { id: 'chrome', name: 'Google Chrome' }],
  ['MSEdgeHTM', { id: 'edge', name: 'Microsoft Edge' }],
  ['BraveHTML', { id: 'brave', name: 'Brave' }],
  ['VivaldiHTM', { id: 'vivaldi', name: 'Vivaldi' }],
  ['ChromiumHTM', { id: 'chromium', name: 'Chromium' }],
  // Firefox registers a suffixed ProgId, matched by prefix.
  ['FirefoxURL-308046B0AF4A39CB', { id: 'firefox', name: 'Firefox' }]
]) {
  test(`detectDefaultBrowser maps Windows ProgId ${progId} to ${expected.id}`, (t) => {
    const { mod } = loadBrowsers(t, { platform: 'win32', progId, env: WIN_ENV });
    assert.deepEqual(mod.detectDefaultBrowser('win32'), expected);
    assert.equal(mod.detectDefaultBrowserId('win32'), expected.id);
  });
}

test('detectDefaultBrowser matches Windows ProgIds case-insensitively', (t) => {
  const { mod } = loadBrowsers(t, { platform: 'win32', progId: 'chromehtml', env: WIN_ENV });
  assert.deepEqual(mod.detectDefaultBrowser('win32'), { id: 'chrome', name: 'Google Chrome' });
});

test('detectDefaultBrowser names unsupported Windows defaults without an id', (t) => {
  for (const [progId, name] of [
    ['OperaStable', 'Opera'],
    ['ArcHTML', 'Arc'],
    ['LibreWolfHTML', 'LibreWolf']
  ]) {
    const { mod } = loadBrowsers(t, { platform: 'win32', progId, env: WIN_ENV });
    assert.deepEqual(mod.detectDefaultBrowser('win32'), { id: null, name }, progId);
    assert.equal(mod.detectDefaultBrowserId('win32'), null, progId);
  }
});

test('detectDefaultBrowser returns nulls for an unknown or unreadable Windows ProgId', (t) => {
  const unknown = loadBrowsers(t, { platform: 'win32', progId: 'SomeOtherBrowserHTML', env: WIN_ENV });
  assert.deepEqual(unknown.mod.detectDefaultBrowser('win32'), { id: null, name: null });

  const unreadable = loadBrowsers(t, { platform: 'win32', progId: null, env: WIN_ENV });
  assert.deepEqual(unreadable.mod.detectDefaultBrowser('win32'), { id: null, name: null });
});

test('detectDefaultBrowser prefers UserChoiceLatest over a stale UserChoice', (t) => {
  const { mod } = loadBrowsers(t, {
    platform: 'win32',
    env: WIN_ENV,
    progId: (key) => (key.includes('UserChoiceLatest') ? 'BraveHTML' : 'FirefoxHTML')
  });
  assert.deepEqual(mod.detectDefaultBrowser('win32'), { id: 'brave', name: 'Brave' });
});

test('detectDefaultBrowser falls back to UserChoice when UserChoiceLatest is absent', (t) => {
  const { mod } = loadBrowsers(t, {
    platform: 'win32',
    env: WIN_ENV,
    progId: (key) => (key.includes('UserChoiceLatest') ? null : 'FirefoxHTML')
  });
  assert.deepEqual(mod.detectDefaultBrowser('win32'), { id: 'firefox', name: 'Firefox' });
});

test('detectInstalledBrowsers puts the Linux system default first and passes sandbox through', (t) => {
  const snap = { kind: 'snap', id: 'firefox' };
  const { mod } = loadBrowsers(t, {
    platform: 'linux',
    xdg: 'firefox.desktop\n',
    linuxHits: {
      chrome: { path: '/usr/bin/google-chrome', sandbox: null },
      firefox: { path: '/snap/bin/firefox', sandbox: snap }
    }
  });
  assert.deepEqual(mod.detectInstalledBrowsers(), [
    {
      id: 'firefox',
      name: 'Firefox',
      engine: 'firefox',
      path: '/snap/bin/firefox',
      sandbox: snap,
      isSystemDefault: true
    },
    {
      id: 'chrome',
      name: 'Google Chrome',
      engine: 'chromium',
      path: '/usr/bin/google-chrome',
      sandbox: null,
      isSystemDefault: false
    }
  ]);
});

test('detectInstalledBrowsers returns an empty list when nothing is installed', (t) => {
  const { mod } = loadBrowsers(t, { platform: 'linux', xdg: null, linuxHits: {} });
  assert.deepEqual(mod.detectInstalledBrowsers(), []);
});

test('detectInstalledBrowsers skips a browser whose probe throws', (t) => {
  const { mod } = loadBrowsers(t, {
    platform: 'linux',
    xdg: null,
    linuxFn(def) {
      if (def.id === 'brave') throw new Error('probe failed');
      if (def.id === 'chrome') return { path: '/usr/bin/google-chrome', sandbox: null };
      return null;
    }
  });
  assert.deepEqual(mod.detectInstalledBrowsers().map((b) => b.id), ['chrome']);
});

test('detectInstalledBrowsers caches for a minute unless forced', (t) => {
  const { mod, state } = linuxChromeFirefox(t);
  const first = mod.detectInstalledBrowsers();
  assert.equal(mod.detectInstalledBrowsers(), first);
  const probesAfterCache = state.linuxCalls.length;

  // A browser installed after the scan only shows up on a forced rescan.
  state.linuxHits.brave = { path: '/usr/bin/brave-browser', sandbox: null };
  state.existsSet.add('/usr/bin/brave-browser');
  assert.deepEqual(mod.detectInstalledBrowsers().map((b) => b.id), ['firefox', 'chrome']);
  assert.equal(state.linuxCalls.length, probesAfterCache);

  const rescanned = mod.detectInstalledBrowsers({ force: true });
  assert.deepEqual(rescanned.map((b) => b.id), ['firefox', 'chrome', 'brave']);
  assert.ok(state.linuxCalls.length > probesAfterCache);
});

test('detectInstalledBrowsers finds macOS app bundles with no sandbox or default', (t) => {
  const { mod } = loadBrowsers(t, {
    platform: 'darwin',
    exists: [CHROME_MAC, FIREFOX_MAC]
  });
  assert.deepEqual(mod.detectInstalledBrowsers(), [
    {
      id: 'chrome',
      name: 'Google Chrome',
      engine: 'chromium',
      path: CHROME_MAC,
      sandbox: null,
      isSystemDefault: false
    },
    {
      id: 'firefox',
      name: 'Firefox',
      engine: 'firefox',
      path: FIREFOX_MAC,
      sandbox: null,
      isSystemDefault: false
    }
  ]);
});

test('detectInstalledBrowsers also checks the per-user macOS Applications folder', (t) => {
  const home = '/Users/tester';
  const perUser = path.join(home, CHROME_MAC);
  const { mod } = loadBrowsers(t, { platform: 'darwin', home, exists: [perUser] });
  assert.deepEqual(mod.detectInstalledBrowsers().map((b) => b.path), [perUser]);
});

test('detectInstalledBrowsers expands Windows paths and puts the ProgId default first', (t) => {
  const { mod } = loadBrowsers(t, {
    platform: 'win32',
    env: WIN_ENV,
    progId: 'MSEdgeHTM',
    exists: [CHROME_WIN, EDGE_WIN_X86]
  });
  const found = mod.detectInstalledBrowsers();
  assert.deepEqual(
    found.map((b) => [b.id, b.path, b.isSystemDefault]),
    [
      ['edge', EDGE_WIN_X86, true],
      ['chrome', CHROME_WIN, false]
    ]
  );
  assert.ok(found.every((b) => b.sandbox === null));
});

test('detectInstalledBrowsers tries later Windows candidates when earlier ones are missing', (t) => {
  const { mod } = loadBrowsers(t, {
    platform: 'win32',
    env: WIN_ENV,
    progId: null,
    exists: [CHROME_WIN_X86]
  });
  assert.deepEqual(mod.detectInstalledBrowsers().map((b) => b.path), [CHROME_WIN_X86]);
});

test('detectInstalledBrowsers falls back to the standard Windows folders without env vars', (t) => {
  const { mod } = loadBrowsers(t, {
    platform: 'win32',
    env: { PROGRAMFILES: null, 'PROGRAMFILES(X86)': null, LOCALAPPDATA: null },
    progId: null,
    exists: [CHROME_WIN]
  });
  assert.deepEqual(mod.detectInstalledBrowsers().map((b) => b.path), [CHROME_WIN]);
});

test('pickSignInBrowser follows the system default for auto, null and no argument', (t) => {
  const { mod } = linuxChromeFirefox(t);
  assert.equal(mod.pickSignInBrowser('auto').id, 'firefox');
  assert.equal(mod.pickSignInBrowser(null).id, 'firefox');
  assert.equal(mod.pickSignInBrowser().id, 'firefox');
});

test('pickSignInBrowser returns the preferred browser when it is installed', (t) => {
  const { mod } = linuxChromeFirefox(t);
  assert.equal(mod.pickSignInBrowser('chrome').id, 'chrome');
  assert.equal(mod.pickSignInBrowser('firefox').id, 'firefox');
});

test('pickSignInBrowser falls back to the system default when the preferred is missing', (t) => {
  const { mod } = linuxChromeFirefox(t);
  assert.equal(mod.pickSignInBrowser('brave').id, 'firefox');
});

test('pickSignInBrowser falls back to the first installed browser without a default', (t) => {
  const { mod } = linuxChromeFirefox(t, { xdg: null });
  assert.equal(mod.pickSignInBrowser('auto').id, 'chrome');
  assert.equal(mod.pickSignInBrowser('brave').id, 'chrome');
});

test('pickSignInBrowser returns null when no browser is installed', (t) => {
  const { mod } = loadBrowsers(t, { platform: 'linux', xdg: null, linuxHits: {} });
  assert.equal(mod.pickSignInBrowser('auto'), null);
  assert.equal(mod.pickSignInBrowser('chrome'), null);
});

test('resolveSignInBrowser reports a present preference and the installed default', (t) => {
  const { mod } = linuxChromeFirefox(t);
  const result = mod.resolveSignInBrowser('chrome');
  assert.equal(result.browser.id, 'chrome');
  assert.equal(result.browser.isSystemDefault, false);
  assert.equal(result.preferredMissing, false);
  assert.equal(result.preferredName, 'Google Chrome');
  assert.deepEqual(result.systemDefault, { id: 'firefox', name: 'Firefox', installed: true });
});

test('resolveSignInBrowser reports a missing preference and falls back to the default', (t) => {
  const { mod } = linuxChromeFirefox(t);
  const result = mod.resolveSignInBrowser('brave');
  assert.equal(result.browser.id, 'firefox');
  assert.equal(result.browser.isSystemDefault, true);
  assert.equal(result.preferredMissing, true);
  assert.equal(result.preferredName, 'Brave');
  assert.deepEqual(result.systemDefault, { id: 'firefox', name: 'Firefox', installed: true });
});

test('resolveSignInBrowser treats an unknown preference as missing with no name', (t) => {
  const { mod } = linuxChromeFirefox(t);
  const result = mod.resolveSignInBrowser('opera');
  assert.equal(result.browser.id, 'firefox');
  assert.equal(result.preferredMissing, true);
  assert.equal(result.preferredName, null);
});

test('resolveSignInBrowser has no missing preference in auto mode', (t) => {
  const { mod } = linuxChromeFirefox(t);
  const result = mod.resolveSignInBrowser('auto');
  assert.equal(result.browser.id, 'firefox');
  assert.equal(result.preferredMissing, false);
  assert.equal(result.preferredName, null);
});

test('resolveSignInBrowser reports a system default that is not installed', (t) => {
  const { mod } = linuxChromeFirefox(t, { xdg: 'brave-browser.desktop\n' });
  const result = mod.resolveSignInBrowser('auto');
  assert.deepEqual(result.systemDefault, { id: 'brave', name: 'Brave', installed: false });
  // Falls back to the first installed browser, flagged as not the default.
  assert.equal(result.browser.id, 'chrome');
  assert.equal(result.browser.isSystemDefault, false);
});

test('resolveSignInBrowser with no browsers and no default returns nulls', (t) => {
  const { mod } = loadBrowsers(t, { platform: 'linux', xdg: null, linuxHits: {} });
  assert.deepEqual(mod.resolveSignInBrowser('auto'), {
    browser: null,
    preferredMissing: false,
    preferredName: null,
    systemDefault: { id: null, name: null, installed: false }
  });
});

test('resolveSignInBrowser names an unsupported Windows default and still picks an installed browser', (t) => {
  const { mod } = loadBrowsers(t, {
    platform: 'win32',
    env: WIN_ENV,
    progId: 'OperaStable',
    exists: [CHROME_WIN]
  });
  const result = mod.resolveSignInBrowser('auto');
  assert.equal(result.browser.id, 'chrome');
  assert.equal(result.browser.isSystemDefault, false);
  assert.deepEqual(result.systemDefault, { id: null, name: 'Opera', installed: false });
});

test('resolveSignInBrowser follows a default that changed since the list was cached', (t) => {
  const { mod, state } = linuxChromeFirefox(t);
  assert.equal(mod.detectInstalledBrowsers()[0].id, 'firefox');

  state.xdg = 'google-chrome.desktop\n';
  const result = mod.resolveSignInBrowser('auto');
  assert.equal(result.browser.id, 'chrome');
  assert.deepEqual(result.systemDefault, { id: 'chrome', name: 'Google Chrome', installed: true });
});

test('resolveSignInBrowser rescans instead of returning a browser whose file vanished', (t) => {
  const { mod, state } = linuxChromeFirefox(t);
  assert.deepEqual(mod.detectInstalledBrowsers().map((b) => b.id), ['firefox', 'chrome']);

  // Chrome is uninstalled after the scan: its path no longer exists and a
  // rescan no longer finds it.
  delete state.linuxHits.chrome;
  state.existsSet.delete('/usr/bin/google-chrome');

  const result = mod.resolveSignInBrowser('chrome');
  assert.equal(result.browser.id, 'firefox');
  assert.equal(result.preferredMissing, true);
  assert.equal(result.preferredName, 'Google Chrome');
});

test('resolveSignInBrowser reuses the cached list while every path still exists', (t) => {
  const { mod, state } = linuxChromeFirefox(t);
  mod.detectInstalledBrowsers();
  const probes = state.linuxCalls.length;

  mod.resolveSignInBrowser('chrome');
  assert.equal(state.linuxCalls.length, probes);
});

test('loadBrowsers twice in one test (restore check follows)', (t) => {
  // Two loads in a row, as happens when one test loads a second scenario
  // before the first test's t.after has run. The second load must not make
  // the first scenario's fakes the values that get restored afterwards.
  loadBrowsers(t, { platform: 'win32', env: WIN_ENV, exists: [CHROME_WIN] });
  loadBrowsers(t, { platform: 'darwin', exists: [CHROME_MAC] });
});

// Runs after the previous test's t.after hooks: the globals must be the real
// ones again, not the win32/darwin fakes from the two loads above.
test('globals are restored after loading twice', () => {
  assert.equal(fs.existsSync, REAL.existsSync);
  assert.equal(os.homedir, REAL.homedir);
  assert.equal(childProcess.execFileSync, REAL.execFileSync);
  assert.equal(process.platform, REAL.platform.value);
  for (const k of Object.keys(WIN_ENV)) {
    assert.equal(process.env[k], REAL.env.get(k), `${k} restored`);
  }
  assert.equal(require.cache[LINUX_BROWSERS_PATH], REAL.linuxCache);
});
