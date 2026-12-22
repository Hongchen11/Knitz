'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { McpClient, buildSpawn } = require('../src/agent/mcp-client');

const SERVER = `
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.id === undefined) return;
  const result = m.method === 'tools/list' ? { tools: [{ name: 'echo', inputSchema: { type: 'object' } }] }
    : m.method === 'tools/call' ? { content: [{ type: 'text', text: m.params.arguments.text }] }
    : {};
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n');
});
`;

test('connects, lists tools and calls one', async () => {
  const client = new McpClient({ command: process.execPath, args: ['-e', SERVER], timeoutMs: 10000 });
  try {
    await client.start();
    assert.deepStrictEqual((await client.listTools()).map((t) => t.name), ['echo']);
    assert.strictEqual((await client.callTool('echo', { text: 'hi' })).content[0].text, 'hi');
  } finally {
    client.close();
  }
});

test('refuses cmd metacharacters on Windows', () => {
  assert.throws(() => buildSpawn('npx', ['a & calc'], 'win32'), /not allowed/);
});
