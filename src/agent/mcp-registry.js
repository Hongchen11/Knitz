// @ts-check
'use strict';

// Search Anthropic's MCP directory. Listings are untrusted: nothing is installed here.
const DIRECTORY_URL = 'https://api.anthropic.com/api/directory/servers?type=remote&visibility=commercial&works_with=claude-api&sort=popular&limit=5000';
// Knitz starts local commands, so remote servers go through this bridge.
const BRIDGE = 'mcp-remote@0.18.1';
// These would be interpreted by the Windows shell that runs npx.
const UNSAFE_ARG = /[&|<>^%!{}"\s]/;
const ICON_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml', 'image/x-icon', 'image/vnd.microsoft.icon']);
const MAX_ICON_BYTES = 200000;
const MAX_RESULTS = 30;
const CACHE_MS = 10 * 60 * 1000;
/** @type {Map<string, string>} */
const iconCache = new Map();
/** @type {{at: number, fetchImpl: any, entries: Array<any>} | null} */
let cache = null;

// Listing URLs must be HTTPS on a named public host, not an IP address or a local name.
function publicUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname;
    const named = host.includes('.') && !/^[\d.]+$/.test(host) && !/\.(local|localhost|internal)$/.test(host);
    return url.protocol === 'https:' && named && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

// Returns null for listings that need a per-user address or have an unsafe one.
/** @param {any} server @returns {any} */
function toEntry(server = {}) {
  const remote = server.remote || {};
  const url = publicUrl(remote.url);
  if (!url || remote.url_regex || UNSAFE_ARG.test(remote.url)) return null;
  const title = String(server.display_name || server.name || '').slice(0, 80);
  const id = String(server.slug || title).replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^[-_]+/, '').slice(0, 40) || 'tool';
  return {
    id,
    title: title || id,
    fullName: url.hostname,
    description: String(server.one_liner || server.description || '').slice(0, 200),
    command: 'npx',
    args: ['-y', BRIDGE, remote.url],
    requiredEnv: [],
    optionalEnv: [],
    signIn: !remote.is_authless,
    iconUrl: String(server.icon_url || '')
  };
}

// Many listings give a web page as their icon, so fall back to the site favicon.
function faviconUrl(value) {
  const url = publicUrl(value);
  if (!url) return '';
  const site = url.hostname.replace(/^(mcp|api|docs)\./, '');
  return `https://t0.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://${site}&size=64`;
}

// The window blocks remote images, so each icon is passed to it as a data URL.
/** @param {string} iconUrl @param {typeof fetch} [fetchImpl] @returns {Promise<string>} */
async function fetchIcon(iconUrl, fetchImpl) {
  if (!publicUrl(iconUrl)) return '';
  if (iconCache.has(iconUrl)) return iconCache.get(iconUrl);
  try {
    const res = await fetchImpl(iconUrl, { signal: AbortSignal.timeout(4000) });
    const type = String(res.headers.get('content-type') || '').split(';')[0];
    if (!res.ok || !publicUrl(res.url) || !ICON_TYPES.has(type)) return '';
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_ICON_BYTES) return '';
    const icon = `data:${type};base64,${bytes.toString('base64')}`;
    iconCache.set(iconUrl, icon);
    return icon;
  } catch {
    return '';
  }
}

async function loadDirectory(fetchImpl) {
  if (cache && cache.fetchImpl === fetchImpl && Date.now() - cache.at < CACHE_MS) return cache.entries;
  const res = await fetchImpl(DIRECTORY_URL, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`The tool directory returned HTTP ${res.status}.`);
  const body = await res.json();
  const entries = (body.servers || []).map(toEntry).filter(Boolean);
  cache = { at: Date.now(), fetchImpl, entries };
  return entries;
}

// The directory arrives sorted by popularity, so matches keep that order.
/** @param {string} [query] @param {typeof fetch} [fetchImpl] @returns {Promise<Array<any>>} */
async function searchRegistry(query, fetchImpl = fetch) {
  const q = String(query || '').trim().slice(0, 100).toLowerCase();
  const entries = await loadDirectory(fetchImpl);
  const matches = entries.filter((e) => !q || `${e.title} ${e.id} ${e.description}`.toLowerCase().includes(q)).slice(0, MAX_RESULTS);
  return Promise.all(matches.map(async (entry) => ({ ...entry, icon: await fetchIcon(entry.iconUrl, fetchImpl) || await fetchIcon(faviconUrl(entry.iconUrl || entry.args[2]), fetchImpl) })));
}

module.exports = { toEntry, fetchIcon, searchRegistry };
