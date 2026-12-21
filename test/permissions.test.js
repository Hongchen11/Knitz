'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { decideCommandPolicy, assessCommandRisk, normalizePermissionMode } = require('../src/agent/command-safety');

const decide = (mode, cmd) => decideCommandPolicy(mode, cmd, assessCommandRisk(cmd));

test('supervised never auto-runs commands', () => {
  assert.strictEqual(decide('supervised', 'npm test').auto, false);
  assert.strictEqual(decide('supervised', 'git status').auto, false);
});

test('allow_some auto-runs read-only workspace inspection commands', () => {
  assert.strictEqual(decide('allow_some', 'git status').auto, true);
  assert.strictEqual(decide('allow_some', 'git diff --stat').auto, true);
  assert.strictEqual(decide('allow_some', 'git log -n 5 --oneline').auto, true);
  assert.strictEqual(decide('allow_some', 'git show HEAD:package.json').auto, true);
  assert.strictEqual(decide('allow_some', 'node --check src/main.js').auto, true);
  assert.strictEqual(decide('allow_some', 'ls -la src').auto, true);
  assert.strictEqual(decide('allow_some', 'pwd').auto, true);
  assert.strictEqual(decide('allow_some', 'Get-ChildItem src').auto, true);
  assert.strictEqual(decide('allow_some', 'Get-Location').auto, true);
});

test('allow_some asks before shell file readers and any path outside the project folder', () => {
  // File readers are excluded from auto-approval (use the jailed read_file tool instead)
  assert.strictEqual(decide('allow_some', 'cat package.json').auto, false);
  assert.strictEqual(decide('allow_some', 'cat /etc/passwd').auto, false);
  assert.strictEqual(decide('allow_some', 'cat ../secrets.env').auto, false);
  assert.strictEqual(decide('allow_some', 'type C:\\Users\\me\\.env').auto, false);
  assert.strictEqual(decide('allow_some', 'Get-Content ..\\..\\secrets.txt').auto, false);

  // Path escapes, absolute paths, home dirs, PowerShell drives, and env expansions always ask
  assert.strictEqual(decide('allow_some', 'ls /etc').auto, false);
  assert.strictEqual(decide('allow_some', 'ls ../other-project').auto, false);
  assert.strictEqual(decide('allow_some', 'ls ~/Documents').auto, false);
  assert.strictEqual(decide('allow_some', 'ls $HOME').auto, false);
  assert.strictEqual(decide('allow_some', 'dir C:\\Users').auto, false);
  assert.strictEqual(decide('allow_some', 'dir %USERPROFILE%').auto, false);
  assert.strictEqual(decide('allow_some', 'Get-ChildItem Env:').auto, false);
  assert.strictEqual(decide('allow_some', 'Get-ChildItem HKCU:\\Software').auto, false);
  assert.strictEqual(decide('allow_some', 'Select-String -Pattern key -Path ../secret.txt').auto, false);
  assert.strictEqual(decide('allow_some', 'git diff --no-index /etc/passwd /dev/null').auto, false);
  assert.strictEqual(decide('allow_some', 'git diff --ext-diff').auto, false);
  assert.strictEqual(decide('allow_some', 'git show HEAD:../secret.txt').auto, false);
  assert.strictEqual(decide('allow_some', 'node --check ../outside.js').auto, false);
  assert.strictEqual(decide('allow_some', 'node --check -e "process.exit(0)"').auto, false);
});

test('allow_some asks before running test/build scripts that execute project code', () => {
  // In Auto-edit mode the agent can edit package.json, tests, or source files first,
  // so running npm/npx/tsc/node --test must always ask the user.
  assert.strictEqual(decide('allow_some', 'npm test').auto, false);
  assert.strictEqual(decide('allow_some', 'npm t').auto, false);
  assert.strictEqual(decide('allow_some', 'npm run test').auto, false);
  assert.strictEqual(decide('allow_some', 'npm run typecheck').auto, false);
  assert.strictEqual(decide('allow_some', 'npm run build').auto, false);
  assert.strictEqual(decide('allow_some', 'npx tsc --noEmit').auto, false);
  assert.strictEqual(decide('allow_some', 'tsc --noEmit').auto, false);
  assert.strictEqual(decide('allow_some', 'node --test test/permissions.test.js').auto, false);
});

test('allow_some asks for unknown, chained or multi-line commands', () => {
  assert.strictEqual(decide('allow_some', 'node build.js').auto, false);
  assert.strictEqual(decide('allow_some', 'git status; node evil.js').auto, false);
  assert.strictEqual(decide('allow_some', 'git status | clip').auto, false);
  assert.strictEqual(decide('allow_some', 'git status\nnode evil.js').auto, false);
  assert.strictEqual(decide('allow_some', 'ls $(pwd)').auto, false);
});

test('turbo runs normal commands but high-risk commands always ask', () => {
  assert.strictEqual(decide('turbo', 'node build.js').auto, true);
  assert.strictEqual(decide('turbo', 'npm test').auto, true);
  assert.strictEqual(decide('turbo', 'Remove-Item -Recurse -Force .\\src').auto, false);
  assert.strictEqual(decide('turbo', 'git reset --hard').auto, false);
  assert.strictEqual(decide('allow_some', 'git reset --hard').auto, false);
});

test('normalizePermissionMode migrates the legacy auto-apply flag', () => {
  assert.strictEqual(normalizePermissionMode(undefined, true), 'allow_some');
  assert.strictEqual(normalizePermissionMode(undefined, false), 'supervised');
  assert.strictEqual(normalizePermissionMode('turbo', false), 'turbo');
  assert.strictEqual(normalizePermissionMode('bogus', false), 'supervised');
});
