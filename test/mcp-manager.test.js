'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const mcp = require('../src/agent/mcp-manager');

test('servers can be added, listed without env values, and removed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'knitz-mcp-'));
  const file = path.join(dir, 'mcp.json');
  mcp.saveServer({ name: 'demo', command: 'node', args: ['s.js'], env: { TOKEN: 'secret' } }, file);
  assert.deepStrictEqual(mcp.describeServers(file), [{ name: 'demo', launch: 'node s.js' }]);
  assert.throws(() => mcp.saveServer({ name: 'demo', command: 'node' }, file), /already exists/);
  assert.throws(() => mcp.saveServer({ name: '__proto__', command: 'node' }, file), /Name/);
  mcp.removeServer('demo', file);
  assert.deepStrictEqual(mcp.describeServers(file), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('servers can be renamed and edited, keeping saved env values', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'knitz-mcp-'));
  const file = path.join(dir, 'mcp.json');
  mcp.saveServer({ name: 'demo', command: 'node', env: { TOKEN: 'secret' } }, file);
  mcp.saveServer({ name: 'other', command: 'node' }, file);
  assert.deepStrictEqual(mcp.getServer('demo', file).envKeys, ['TOKEN']);
  assert.throws(() => mcp.updateServer('demo', { name: 'other', command: 'node' }, file), /already exists/);
  mcp.updateServer('demo', { name: 'renamed', command: 'npx', args: ['x'], env: { TOKEN: '' } }, file);
  const servers = mcp.loadServers(file);
  assert.deepStrictEqual(Object.keys(servers), ['renamed', 'other']);
  assert.deepStrictEqual(servers.renamed, { command: 'npx', args: ['x'], env: { TOKEN: 'secret' } });
  fs.rmSync(dir, { recursive: true, force: true });
});
