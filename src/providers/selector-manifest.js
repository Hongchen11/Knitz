// @ts-check
'use strict';

/**
 * Signed remote selector manifest service (Layer 5).
 *
 * Allows Knitz to hot-patch broken AI website CSS selectors in minutes without waiting for a
 * full Electron build/reinstall, while staying strictly data-only and cryptographically verified:
 *   - Only CSS selector strings for allowlisted features/providers are accepted (never JS code).
 *   - Every manifest (remote AND local disk cache) MUST verify against a pinned Ed25519 public key.
 *   - Fails closed: if no public key is pinned or verification fails, bundled defaults remain in effect.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const { sanitizeSelectorOverrides } = require('./selectors');

const SCHEMA_VERSION = 1;
const MAX_MANIFEST_BYTES = 64 * 1024;
const FETCH_TIMEOUT_MS = 10_000;
const DEFAULT_REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
const DEFAULT_LAZY_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
const DEFAULT_MANIFEST_URL = 'https://raw.githubusercontent.com/hubforge-labs/Knitz/main/selectors-manifest.json';

/**
 * Maintainer Ed25519 public key (SPKI PEM) used to verify remote selector manifests.
 * Run `node scripts/sign-selector-manifest.js --keygen` to rotate the keypair, store the private
 * key securely outside the repo (e.g. GitHub Actions secret `KNITZ_MANIFEST_PRIVATE_KEY`),
 * and update the pinned public key PEM here.
 */
const DEFAULT_MANIFEST_PUBLIC_KEY_PEM = [
  '-----BEGIN PUBLIC KEY-----',
  'MCowBQYDK2VwAyEArLO19sh6JQcKxVsuK/fWa5oYwCY75MUHrqWRqNinXU4=',
  '-----END PUBLIC KEY-----'
].join('\n');

/**
 * Deterministically serialize any JSON value with sorted object keys so whitespace or key order
 * differences never break signature verification.
 * @param {unknown} value
 * @returns {string}
 */
function canonicalJson(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(/** @type {any} */ (value)[k])}`);
  return `{${entries.join(',')}}`;
}

/**
 * Build the exact canonical payload string signed by Ed25519.
 * @param {{ schemaVersion?: number, version?: string, updatedAt?: string, selectors?: unknown }} manifest
 * @returns {string}
 */
function canonicalizeManifestPayload(manifest) {
  return canonicalJson({
    schemaVersion: Number(manifest && manifest.schemaVersion),
    version: String((manifest && manifest.version) || '').trim(),
    updatedAt: String((manifest && manifest.updatedAt) || '').trim(),
    selectors: manifest && typeof manifest.selectors === 'object' && !Array.isArray(manifest.selectors)
      ? manifest.selectors
      : {}
  });
}

/**
 * Compare dotted numeric version strings (e.g. "2026.12.22.2" > "2026.12.22.1").
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareManifestVersions(a, b) {
  const pa = String(a || '').trim().split('.').map((part) => Number(part));
  const pb = String(b || '').trim().split('.').map((part) => Number(part));
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const na = Number.isFinite(pa[i]) ? pa[i] : 0;
    const nb = Number.isFinite(pb[i]) ? pb[i] : 0;
    if (na !== nb) return na > nb ? 1 : -1;
  }
  return 0;
}

/**
 * Sign a manifest payload using an Ed25519 private key PEM.
 * @param {{ schemaVersion?: number, version: string, updatedAt: string, selectors: Record<string, Record<string, string[]>> }} payload
 * @param {string | crypto.KeyObject} privateKeyPem
 * @returns {{ schemaVersion: number, version: string, updatedAt: string, selectors: Record<string, Record<string, string[]>>, signature: string }}
 */
function signSelectorManifest(payload, privateKeyPem) {
  const cleanPayload = {
    schemaVersion: SCHEMA_VERSION,
    version: String(payload.version || '').trim(),
    updatedAt: String(payload.updatedAt || '').trim(),
    selectors: sanitizeSelectorOverrides(payload.selectors || {})
  };
  if (!/^\d+(?:\.\d+){0,5}$/.test(cleanPayload.version)) {
    throw new Error('Manifest version must be a dotted numeric version (e.g. 2026.12.22.1)');
  }
  const canonical = canonicalizeManifestPayload(cleanPayload);
  const sig = crypto.sign(null, Buffer.from(canonical, 'utf8'), privateKeyPem).toString('base64');
  return {
    ...cleanPayload,
    signature: sig
  };
}

/**
 * Verify a raw manifest object against a pinned Ed25519 public key.
 * Strictly fails closed on missing key, invalid schema, bad signature, or oversized data.
 *
 * @param {unknown} rawManifest
 * @param {string | crypto.KeyObject} publicKeyPem
 * @returns {{ ok: boolean, reason?: string, manifest?: { schemaVersion: number, version: string, updatedAt: string, selectors: Record<string, Record<string, string[]>>, signature: string } }} reason is set when ok is false, manifest when it is true
 */
function verifySelectorManifest(rawManifest, publicKeyPem) {
  if (!publicKeyPem || (typeof publicKeyPem === 'string' && !publicKeyPem.trim())) {
    return { ok: false, reason: 'no public key configured' };
  }
  if (!rawManifest || typeof rawManifest !== 'object' || Array.isArray(rawManifest)) {
    return { ok: false, reason: 'manifest must be a JSON object' };
  }
  const m = /** @type {Record<string, any>} */ (rawManifest);
  if (Number(m.schemaVersion) !== SCHEMA_VERSION) {
    return { ok: false, reason: `unsupported schemaVersion: ${m.schemaVersion}` };
  }
  const version = typeof m.version === 'string' ? m.version.trim() : '';
  if (!/^\d+(?:\.\d+){0,5}$/.test(version)) {
    return { ok: false, reason: 'invalid manifest version' };
  }
  const updatedAt = typeof m.updatedAt === 'string' ? m.updatedAt.trim() : '';
  if (!updatedAt || updatedAt.length > 64) {
    return { ok: false, reason: 'invalid updatedAt timestamp' };
  }
  if (!m.selectors || typeof m.selectors !== 'object' || Array.isArray(m.selectors)) {
    return { ok: false, reason: 'invalid selectors field' };
  }
  const signature = typeof m.signature === 'string' ? m.signature.trim() : '';
  if (!signature || signature.length > 256) {
    return { ok: false, reason: 'missing or malformed signature' };
  }

  let sigBytes;
  try {
    sigBytes = Buffer.from(signature, 'base64');
    if (sigBytes.length !== 64) {
      return { ok: false, reason: 'invalid Ed25519 signature length' };
    }
  } catch (_) {
    return { ok: false, reason: 'invalid base64 signature' };
  }

  let verified = false;
  try {
    const canonical = canonicalizeManifestPayload(m);
    verified = crypto.verify(null, Buffer.from(canonical, 'utf8'), publicKeyPem, sigBytes);
  } catch (err) {
    return { ok: false, reason: `signature verification error: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (!verified) {
    return { ok: false, reason: 'signature mismatch' };
  }

  const sanitizedSelectors = sanitizeSelectorOverrides(m.selectors);
  return {
    ok: true,
    manifest: {
      schemaVersion: SCHEMA_VERSION,
      version,
      updatedAt,
      selectors: sanitizedSelectors,
      signature
    }
  };
}

/**
 * Fetch a small JSON document over HTTPS with strict size and timeout caps.
 * @param {string} url
 * @param {{ timeoutMs?: number, maxBytes?: number }} [opts]
 * @returns {Promise<unknown>}
 */
function fetchHttpsJson(url, { timeoutMs = FETCH_TIMEOUT_MS, maxBytes = MAX_MANIFEST_BYTES } = {}) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (_) {
      reject(new Error('Invalid manifest URL'));
      return;
    }
    if (parsed.protocol !== 'https:') {
      reject(new Error('Manifest URL must use https:'));
      return;
    }
    const req = https.get(parsed, {
      headers: {
        'User-Agent': 'Knitz-Selector-Manifest/1',
        Accept: 'application/json'
      }
    }, (res) => {
      const status = res.statusCode || 0;
      if (status < 200 || status >= 300) {
        res.resume();
        reject(new Error(`HTTP ${status}`));
        return;
      }
      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > maxBytes) {
          req.destroy(new Error('Manifest exceeds maximum allowed size'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        try {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve(JSON.parse(text));
        } catch (err) {
          reject(new Error(`Invalid manifest JSON: ${err instanceof Error ? err.message : String(err)}`));
        }
      });
    });

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error('Manifest fetch timed out'));
    });
    req.on('error', reject);
  });
}

class SelectorManifestService {
  /**
   * @param {{
   *   cachePath?: string | null,
   *   publicKeyPem?: string | crypto.KeyObject,
   *   manifestUrl?: string,
   *   fetchJson?: (url: string) => Promise<unknown>,
   *   minRefreshIntervalMs?: number,
   *   lazyRefreshCooldownMs?: number,
   *   onOverridesUpdated?: (overrides: Record<string, Record<string, string[]>>, meta: { version: string, updatedAt: string, source: string }) => void,
   *   log?: (msg: string) => void
   * }} [options]
   */
  constructor(options = {}) {
    this.cachePath = options.cachePath || null;
    this.publicKeyPem = options.publicKeyPem !== undefined ? options.publicKeyPem : DEFAULT_MANIFEST_PUBLIC_KEY_PEM;
    this.manifestUrl = options.manifestUrl || DEFAULT_MANIFEST_URL;
    this.fetchJson = options.fetchJson || ((url) => fetchHttpsJson(url));
    this.minRefreshIntervalMs = Number(options.minRefreshIntervalMs) || DEFAULT_REFRESH_INTERVAL_MS;
    this.lazyRefreshCooldownMs = Number(options.lazyRefreshCooldownMs) || DEFAULT_LAZY_COOLDOWN_MS;
    this.onOverridesUpdated = typeof options.onOverridesUpdated === 'function' ? options.onOverridesUpdated : null;
    this.log = typeof options.log === 'function' ? options.log : () => {};

    /** @type {{ version: string, updatedAt: string, selectors: Record<string, Record<string, string[]>> } | null} */
    this.activeManifest = null;
    this.lastCheckedAt = 0;
    this.lastError = null;
    /** @type {Promise<{ ok: boolean, updated: boolean, reason?: string }> | null} */
    this.inFlight = null;
  }

  isConfigured() {
    return Boolean(
      this.publicKeyPem &&
      (typeof this.publicKeyPem !== 'string' || this.publicKeyPem.trim().length > 0)
    );
  }

  /**
   * Synchronously load and cryptographically re-verify any cached manifest from disk.
   */
  loadCacheSync() {
    if (!this.cachePath || !this.isConfigured()) return false;
    try {
      if (!fs.existsSync(this.cachePath)) return false;
      const stat = fs.statSync(this.cachePath);
      if (stat.size > MAX_MANIFEST_BYTES) {
        this.log('[selector-manifest] ignoring oversized cache file');
        return false;
      }
      const parsed = JSON.parse(fs.readFileSync(this.cachePath, 'utf8'));
      const verdict = verifySelectorManifest(parsed, this.publicKeyPem);
      if (!verdict.ok) {
        this.log(`[selector-manifest] rejected cached manifest: ${verdict.reason}`);
        return false;
      }
      this.activeManifest = {
        version: verdict.manifest.version,
        updatedAt: verdict.manifest.updatedAt,
        selectors: verdict.manifest.selectors
      };
      return true;
    } catch (err) {
      this.log(`[selector-manifest] failed reading cache: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  /** @returns {Record<string, Record<string, string[]>>} */
  getOverrides() {
    if (!this.activeManifest) return {};
    return sanitizeSelectorOverrides(this.activeManifest.selectors);
  }

  getStatus() {
    let overrideCount = 0;
    if (this.activeManifest && this.activeManifest.selectors) {
      for (const scopeMap of Object.values(this.activeManifest.selectors)) {
        for (const list of Object.values(scopeMap)) {
          overrideCount += Array.isArray(list) ? list.length : 0;
        }
      }
    }
    return {
      configured: this.isConfigured(),
      version: this.activeManifest ? this.activeManifest.version : null,
      updatedAt: this.activeManifest ? this.activeManifest.updatedAt : null,
      overrideCount,
      lastCheckedAt: this.lastCheckedAt || null,
      lastError: this.lastError
    };
  }

  /**
   * Fetch, verify, cache, and apply a remote selector manifest.
   * @param {{ reason?: 'startup' | 'scheduled' | 'selector-health' | 'manual', force?: boolean, now?: number }} [opts]
   */
  async refresh({ reason = 'scheduled', force = false, now = Date.now() } = {}) {
    if (!this.isConfigured()) {
      return { ok: false, updated: false, reason: 'no public key configured' };
    }
    if (this.inFlight) return this.inFlight;

    const cooldown = reason === 'selector-health'
      ? this.lazyRefreshCooldownMs
      : this.minRefreshIntervalMs;

    if (!force && this.lastCheckedAt > 0 && now - this.lastCheckedAt < cooldown) {
      return { ok: true, updated: false, reason: 'throttled' };
    }

    this.inFlight = (async () => {
      this.lastCheckedAt = now;
      try {
        const raw = await this.fetchJson(this.manifestUrl);
        const verdict = verifySelectorManifest(raw, this.publicKeyPem);
        if (!verdict.ok) {
          this.lastError = verdict.reason;
          this.log(`[selector-manifest] rejected remote manifest (${reason}): ${verdict.reason}`);
          return { ok: false, updated: false, reason: verdict.reason };
        }

        const next = verdict.manifest;
        if (this.activeManifest && compareManifestVersions(next.version, this.activeManifest.version) < 0) {
          this.lastError = 'downgrade rejected';
          this.log(`[selector-manifest] ignored older manifest ${next.version} (active ${this.activeManifest.version})`);
          return { ok: false, updated: false, reason: 'downgrade rejected' };
        }

        const prevJson = this.activeManifest ? canonicalJson(this.activeManifest) : '';
        const nextActive = {
          version: next.version,
          updatedAt: next.updatedAt,
          selectors: next.selectors
        };
        const changed = canonicalJson(nextActive) !== prevJson;
        this.activeManifest = nextActive;
        this.lastError = null;

        if (this.cachePath) {
          try {
            fs.mkdirSync(path.dirname(this.cachePath), { recursive: true });
            const tmpPath = `${this.cachePath}.tmp`;
            fs.writeFileSync(tmpPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
            fs.renameSync(tmpPath, this.cachePath);
          } catch (err) {
            this.log(`[selector-manifest] cache write failed: ${err instanceof Error ? err.message : String(err)}`);
          }
        }

        if (changed && this.onOverridesUpdated) {
          this.onOverridesUpdated(this.getOverrides(), {
            version: next.version,
            updatedAt: next.updatedAt,
            source: reason
          });
        }
        return { ok: true, updated: changed };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.lastError = msg;
        this.log(`[selector-manifest] fetch failed (${reason}): ${msg}`);
        return { ok: false, updated: false, reason: msg };
      } finally {
        this.inFlight = null;
      }
    })();

    return this.inFlight;
  }
}

module.exports = {
  SCHEMA_VERSION,
  MAX_MANIFEST_BYTES,
  DEFAULT_MANIFEST_URL,
  DEFAULT_MANIFEST_PUBLIC_KEY_PEM,
  canonicalJson,
  canonicalizeManifestPayload,
  compareManifestVersions,
  signSelectorManifest,
  verifySelectorManifest,
  fetchHttpsJson,
  SelectorManifestService
};
