'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { toEntry, fetchIcon, searchRegistry } = require('../src/agent/mcp-registry');

const server = (remote, extra) => ({ slug: 'my-tool', display_name: 'My Tool', one_liner: 'Does things', remote: { url: 'https://mcp.example.com/mcp', ...remote }, ...extra });

test('connects through the pinned bridge', () => {
  const e = toEntry(server({}));
  assert.strictEqual(e.id, 'my-tool');
  assert.deepStrictEqual(e.args, ['-y', 'mcp-remote@0.18.1', 'https://mcp.example.com/mcp']);
  assert.strictEqual(e.signIn, true);
});

test('rejects unsafe or per-user addresses', () => {
  for (const url of ['http://mcp.example.com', 'https://127.0.0.1/mcp', 'https://localhost/mcp', 'https://a.example.com/?x=1&calc', undefined]) {
    assert.strictEqual(toEntry(server({ url })), null, String(url));
  }
  assert.strictEqual(toEntry(server({ url_regex: '.*' })), null);
});

test('search reports HTTP errors', async () => {
  await assert.rejects(searchRegistry('x', async () => ({ ok: false, status: 500 })), /HTTP 500/);
});

test('search filters by text', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => ({ servers: [server({}), server({}, { slug: 'other', display_name: 'Other', one_liner: '' })] }) });
  const found = await searchRegistry('my tool', fetchImpl);
  assert.deepStrictEqual(found.map((e) => e.id), ['my-tool']);
});

test('rejects an icon that redirects to a local address', async () => {
  const res = { ok: true, url: 'https://127.0.0.1/a.png', headers: new Headers({ 'content-type': 'image/png' }) };
  assert.strictEqual(await fetchIcon('https://icons.example.com/a.png', async () => res), '');
});
