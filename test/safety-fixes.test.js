'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { assessCommandRisk, decideCommandPolicy } = require('../src/agent/command-safety');
const { sanitizeFilename } = require('../src/handoff/artifacts');

test('destructive forms need approval in turbo mode', () => {
  const commands = [
    'Get-ChildItem . -Recurse | Remove-Item -Force',
    String.raw`[IO.Directory]::Delete("C:\Temp\x", $true)`,
    `node -e "require('fs').rmSync('.',{recursive:true})"`,
    'powershell -enc ZQBjAGgAbwA=',
    'Clear-Content README.md'
  ];
  for (const cmd of commands) {
    const risk = assessCommandRisk(cmd);
    assert.equal(risk.level, 'high', cmd);
    assert.equal(decideCommandPolicy('turbo', cmd, risk).auto, false, cmd);
  }
});

test('sanitizeFilename handles bad Windows names', () => {
  assert.equal(sanitizeFilename('nul'), '_nul');
  assert.equal(sanitizeFilename('CON.txt'), '_CON.txt');
  assert.equal(sanitizeFilename('report.'), 'report');
  assert.equal(sanitizeFilename('..'), 'artifact.txt');
  const long = sanitizeFilename('a'.repeat(300) + '.txt');
  assert.equal(long.length, 120);
  assert.ok(long.endsWith('.txt'));
});
