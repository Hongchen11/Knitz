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

const iconRes = (url, type = 'image/png', bytes = [137, 80, 78, 71]) => ({
  ok: true,
  url,
  headers: new Headers({ 'content-type': type }),
  arrayBuffer: async () => new Uint8Array(bytes).buffer
});

test('accepts an allowed icon type with parameters', async () => {
  const url = 'https://icons-accept.example.com/a.png';
  const icon = await fetchIcon(url, async () => iconRes(url, 'image/png; charset=binary'));
  assert.strictEqual(icon, 'data:image/png;base64,iVBORw==');
});

test('rejects an icon that is not an image', async () => {
  const url = 'https://icons-html.example.com/page';
  assert.strictEqual(await fetchIcon(url, async () => iconRes(url, 'text/html')), '');
});

test('rejects an icon over the size limit, accepts one at it', async () => {
  const big = 'https://icons-big.example.com/a.png';
  assert.strictEqual(await fetchIcon(big, async () => iconRes(big, 'image/png', new Uint8Array(200001))), '');
  const exact = 'https://icons-exact.example.com/a.png';
  const icon = await fetchIcon(exact, async () => iconRes(exact, 'image/png', new Uint8Array(200000)));
  assert.ok(icon.startsWith('data:image/png;base64,'));
});

test('caches a fetched icon', async () => {
  const url = 'https://icons-cache.example.com/a.png';
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return iconRes(url); };
  const first = await fetchIcon(url, fetchImpl);
  assert.strictEqual(await fetchIcon(url, fetchImpl), first);
  assert.strictEqual(calls, 1);
});

test('search returns at most 30 results, in directory order', async () => {
  const servers = Array.from({ length: 35 }, (_, i) => server(
    { url: `https://mcp${i}.cap.example.com/mcp` },
    { slug: `tool-${i}`, display_name: `Tool ${i}`, icon_url: '' }
  ));
  const fetchImpl = async (url) => (url.includes('api.anthropic.com')
    ? { ok: true, json: async () => ({ servers }) }
    : iconRes(url));
  const found = await searchRegistry('', fetchImpl);
  assert.strictEqual(found.length, 30);
  assert.strictEqual(found[0].id, 'tool-0');
  assert.strictEqual(found[29].id, 'tool-29');
});

test('search caches the directory for the same fetch', async () => {
  let directoryCalls = 0;
  const fetchImpl = async (url) => {
    if (!url.includes('api.anthropic.com')) return iconRes(url);
    directoryCalls += 1;
    return { ok: true, json: async () => ({ servers: [server({}, { icon_url: '' })] }) };
  };
  await searchRegistry('my', fetchImpl);
  await searchRegistry('tool', fetchImpl);
  assert.strictEqual(directoryCalls, 1);
});

test('falls back to the site favicon when the icon is a web page', async () => {
  const requested = [];
  const listing = server(
    { url: 'https://mcp.fallback.example.com/mcp' },
    { icon_url: 'https://mcp.fallback.example.com/icon-page' }
  );
  const fetchImpl = async (url) => {
    requested.push(url);
    if (url.includes('api.anthropic.com')) return { ok: true, json: async () => ({ servers: [listing] }) };
    if (url.includes('icon-page')) return iconRes(url, 'text/html');
    return iconRes(url);
  };
  const found = await searchRegistry('my', fetchImpl);
  assert.ok(found[0].icon.startsWith('data:image/png;base64,'));
  assert.ok(requested.some((u) => u.startsWith('https://t0.gstatic.com/faviconV2') && u.includes('fallback.example.com')));
});

test('falls back to the favicon of the server address when there is no icon', async () => {
  const requested = [];
  const listing = server({ url: 'https://api.noicon.example.com/mcp' }, { icon_url: '' });
  const fetchImpl = async (url) => {
    requested.push(url);
    if (url.includes('api.anthropic.com')) return { ok: true, json: async () => ({ servers: [listing] }) };
    return iconRes(url);
  };
  const found = await searchRegistry('my', fetchImpl);
  assert.ok(found[0].icon.startsWith('data:image/png;base64,'));
  assert.ok(requested.some((u) => u.startsWith('https://t0.gstatic.com/faviconV2') && u.includes('noicon.example.com')));
});

test('fetchIcon returns empty string on a failed response', async () => {
  assert.strictEqual(await fetchIcon('https://icons.example.com/a.png', async () => ({ ok: false, status: 404 })), '');
});



