// @ts-check
'use strict';

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);
const MAX_GIT_OUTPUT_BYTES = 1024 * 1024;
const GIT_TIMEOUT_MS = 60_000;
const GITHUB_FETCH_TIMEOUT_MS = 15_000;
const MAX_RELEASE_NOTES_CHARS = 8_000;
const DEFAULT_GITHUB_REPO = 'hubforge-labs/Knitz';

const SKIP_SECTION_RE = /^\s*(?:install(?:ation)?|setup|checksums?|sha-?256|downloads?|verification)\b/i;

/**
 * @param {string} raw
 * @returns {{ major: number, minor: number, patch: number, prerelease: string[] } | null}
 */
function parseSemver(raw) {
  const clean = String(raw || '').trim();
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/i.exec(clean);
  if (!m) return null;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null;
  }
  const prerelease = m[4] ? m[4].split('.').filter(Boolean) : [];
  return { major, minor, patch, prerelease };
}

/**
 * Compare two SemVer strings (`1` if a > b, `-1` if a < b, `0` if equal, `null` if invalid).
 * @param {string} a
 * @param {string} b
 * @returns {number | null}
 */
function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  const preA = pa.prerelease;
  const preB = pb.prerelease;
  if (preA.length === 0 && preB.length === 0) return 0;
  if (preA.length === 0) return 1;
  if (preB.length === 0) return -1;

  const len = Math.max(preA.length, preB.length);
  for (let i = 0; i < len; i += 1) {
    if (i >= preA.length) return -1;
    if (i >= preB.length) return 1;
    const idA = preA[i];
    const idB = preB[i];
    if (idA === idB) continue;
    const numA = /^\d+$/.test(idA);
    const numB = /^\d+$/.test(idB);
    if (numA && numB) {
      return Number(idA) > Number(idB) ? 1 : -1;
    }
    if (numA !== numB) return numA ? -1 : 1;
    return idA > idB ? 1 : -1;
  }
  return 0;
}

/**
 * @param {string} candidate
 * @param {string} current
 * @returns {boolean}
 */
function isNewerVersion(candidate, current) {
  const cmp = compareSemver(candidate, current);
  return cmp !== null && cmp > 0;
}

/**
 * @param {string} text
 * @returns {string}
 */
function decodeHtmlEntities(text) {
  return String(text || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d{1,7});/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/gi, '&');
}

/**
 * Convert HTML release notes (e.g. from electron-updater's GitHub Atom feed) into clean Markdown.
 * @param {string} html
 * @returns {string}
 */
function htmlToMarkdown(html) {
  let s = String(html || '');
  s = s.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  s = s.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, lvl, inner) => {
    const hashes = '#'.repeat(Math.min(4, Math.max(2, Number(lvl) || 3)));
    const cleanInner = inner.replace(/<[^>]+>/g, '').trim();
    return cleanInner ? `\n${hashes} ${cleanInner}\n` : '\n';
  });
  s = s.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, _tag, inner) => {
    const cleanInner = inner.replace(/<[^>]+>/g, '').trim();
    return cleanInner ? `**${cleanInner}**` : '';
  });
  s = s.replace(/<(code|tt)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, _tag, inner) => {
    const cleanInner = decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).replace(/`/g, "'").trim();
    return cleanInner ? `\`${cleanInner}\`` : '';
  });
  s = s.replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, (_, inner) => inner.replace(/<[^>]+>/g, ''));
  s = s.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, inner) => {
    const line = inner.replace(/\r?\n+/g, ' ').replace(/<[^>]+>/g, '').trim();
    return line ? `\n- ${line}` : '';
  });
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(?:p|div|ul|ol|blockquote|tr|section)>/gi, '\n');
  s = s.replace(/<hr\s*\/?>/gi, '\n---\n');
  s = s.replace(/<[^>]+>/g, '');
  return decodeHtmlEntities(s);
}

/**
 * Strip download/checksum boilerplate sections and normalize whitespace for display.
 * @param {string} markdown
 * @returns {string}
 */
function cleanReleaseMarkdown(markdown) {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let skippingLevel = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (heading) {
      const level = heading[1].length;
      const title = heading[2].trim();
      if (skippingLevel > 0 && level <= skippingLevel) {
        skippingLevel = 0;
      }
      if (skippingLevel > 0) continue;
      if (SKIP_SECTION_RE.test(title)) {
        skippingLevel = level;
        continue;
      }
      out.push(`${heading[1]} ${title}`);
      continue;
    }
    if (skippingLevel > 0) continue;
    if (/^\*\*full changelog\*\*/i.test(trimmed) || /^full changelog:/i.test(trimmed)) continue;
    out.push(rawLine.replace(/[ \t]+$/g, ''));
  }

  let cleaned = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (cleaned.length > MAX_RELEASE_NOTES_CHARS) {
    cleaned = `${cleaned.slice(0, MAX_RELEASE_NOTES_CHARS - 1).trimEnd()}…`;
  }
  return cleaned;
}

/**
 * Normalize `electron-updater` or GitHub REST release notes into safe, readable Markdown.
 * @param {unknown} rawNotes
 * @returns {string}
 */
function normalizeReleaseNotes(rawNotes) {
  if (!rawNotes) return '';
  if (Array.isArray(rawNotes)) {
    /** @type {Array<{ ver: string, note: string }>} */
    const entries = [];
    for (const item of rawNotes) {
      if (!item) continue;
      if (typeof item === 'string') {
        const note = normalizeReleaseNotes(item);
        if (note) entries.push({ ver: '', note });
        continue;
      }
      if (typeof item === 'object') {
        const entry = /** @type {{ version?: unknown, note?: unknown }} */ (item);
        const note = normalizeReleaseNotes(entry.note);
        if (!note) continue;
        const ver = typeof entry.version === 'string' && entry.version.trim()
          ? entry.version.trim().replace(/^v/i, '')
          : '';
        entries.push({ ver, note });
      }
    }
    const includeVersionHeadings = entries.length > 1;
    const sections = entries.map(({ ver, note }) => (includeVersionHeadings && ver ? `## v${ver}\n${note}` : note));
    const combined = sections.join('\n\n').trim();
    return combined.length > MAX_RELEASE_NOTES_CHARS
      ? `${combined.slice(0, MAX_RELEASE_NOTES_CHARS - 1).trimEnd()}…`
      : combined;
  }
  if (typeof rawNotes !== 'string') return '';
  const looksLikeHtml = /<(?:h[1-6]|ul|ol|li|p|div|br|strong|b|code|tt|a|blockquote|table|section|hr)\b/i.test(rawNotes);
  const markdown = looksLikeHtml ? htmlToMarkdown(rawNotes) : rawNotes;
  return cleanReleaseMarkdown(markdown);
}

/**
 * Pick the most appropriate asset download URL from a GitHub Release assets list.
 * @param {Array<{ name?: string, browser_download_url?: string }>} assets
 * @param {{ platform?: string, isPortable?: boolean, isAppImage?: boolean }} [opts]
 * @returns {string | null}
 */
function pickReleaseAssetUrl(assets, { platform = process.platform, isPortable = false, isAppImage = false } = {}) {
  if (!Array.isArray(assets) || assets.length === 0) return null;
  const safeAssets = assets.filter((a) => {
    if (!a || typeof a.name !== 'string' || typeof a.browser_download_url !== 'string') return false;
    return /^https:\/\/(?:github\.com|objects\.githubusercontent\.com)\//i.test(a.browser_download_url);
  });
  const find = (predicate) => {
    const hit = safeAssets.find((a) => predicate(String(a.name)));
    return hit && hit.browser_download_url ? hit.browser_download_url : null;
  };

  if (platform === 'win32') {
    if (isPortable) {
      return find((n) => /\.exe$/i.test(n) && /portable/i.test(n))
        || find((n) => /\.exe$/i.test(n) && !/setup/i.test(n))
        || find((n) => /\.exe$/i.test(n));
    }
    return find((n) => /\.exe$/i.test(n) && /setup/i.test(n)) || find((n) => /\.exe$/i.test(n));
  }
  if (platform === 'linux') {
    if (isAppImage) {
      return find((n) => /\.appimage$/i.test(n)) || find((n) => /\.tar\.gz$/i.test(n));
    }
    return find((n) => /\.tar\.gz$/i.test(n)) || find((n) => /\.appimage$/i.test(n));
  }
  if (platform === 'darwin') {
    return find((n) => /\.dmg$/i.test(n)) || find((n) => /\.zip$/i.test(n));
  }
  return null;
}

/**
 * Query GitHub Releases for the latest stable release (used for builds without in-place installers
 * and as a release-notes fallback).
 * @param {{
 *   currentVersion?: string,
 *   repo?: string,
 *   fetchImpl?: typeof globalThis.fetch,
 *   platform?: string,
 *   isPortable?: boolean,
 *   isAppImage?: boolean
 * }} [opts]
 */
async function fetchLatestGithubRelease({
  currentVersion = '0.0.0',
  repo = DEFAULT_GITHUB_REPO,
  fetchImpl = globalThis.fetch,
  platform = process.platform,
  isPortable = false,
  isAppImage = false
} = {}) {
  if (typeof fetchImpl !== 'function') {
    return { ok: false, error: 'Fetch API is not available in this runtime.' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GITHUB_FETCH_TIMEOUT_MS);
  if (typeof timer.unref === 'function') timer.unref();
  try {
    const res = await fetchImpl(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Knitz-Updater'
      },
      signal: controller.signal
    });
    if (!res.ok) {
      return { ok: false, error: `GitHub Releases returned HTTP ${res.status}.` };
    }
    const data = /** @type {Record<string, any>} */ (await res.json());
    if (!data || typeof data !== 'object' || data.draft || data.prerelease) {
      return { ok: false, error: 'No stable release metadata found.' };
    }
    const rawTag = String(data.tag_name || '').trim();
    const parsed = parseSemver(rawTag);
    if (!parsed) {
      return { ok: false, error: `Latest release tag "${rawTag}" is not valid SemVer.` };
    }
    const version = rawTag.replace(/^v/i, '');
    const fallbackUrl = `https://github.com/${repo}/releases/latest`;
    const releaseUrl = typeof data.html_url === 'string' && /^https:\/\/github\.com\//i.test(data.html_url)
      ? data.html_url
      : fallbackUrl;
    const downloadUrl = pickReleaseAssetUrl(data.assets || [], { platform, isPortable, isAppImage }) || releaseUrl;
    return {
      ok: true,
      available: isNewerVersion(version, currentVersion),
      version,
      releaseName: typeof data.name === 'string' ? data.name.trim() : '',
      releaseDate: typeof data.published_at === 'string' ? data.published_at : '',
      releaseNotes: normalizeReleaseNotes(data.body || ''),
      downloadUrl,
      releaseUrl
    };
  } catch (err) {
    const msg = err && typeof err === 'object' && 'message' in err ? String(err.message) : String(err);
    return { ok: false, error: `Could not reach GitHub Releases: ${msg}` };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param {string} subjectsText
 * @param {number} totalCommits
 * @returns {string}
 */
function formatCommitSubjectsAsNotes(subjectsText, totalCommits) {
  const lines = String(subjectsText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return '';

  /** @type {string[]} */
  const features = [];
  /** @type {string[]} */
  const fixes = [];
  /** @type {string[]} */
  const other = [];

  for (const subject of lines) {
    const m = /^(feat|fix|perf|refactor|ui|docs|chore|test|security)(?:\([^)]+\))?!?:\s*(.+)$/i.exec(subject);
    if (!m) {
      other.push(subject);
      continue;
    }
    const kind = m[1].toLowerCase();
    const rest = m[2].trim();
    if (kind === 'feat') features.push(rest);
    else if (kind === 'fix' || kind === 'security') fixes.push(rest);
    else if (kind === 'perf' || kind === 'refactor' || kind === 'ui' || kind === 'docs') other.push(rest);
    else other.push(subject);
  }

  const sections = [];
  if (features.length) sections.push(`### New Features\n${features.map((s) => `- ${s}`).join('\n')}`);
  if (fixes.length) sections.push(`### Fixes & Patches\n${fixes.map((s) => `- ${s}`).join('\n')}`);
  if (other.length) sections.push(`### Improvements & Other Changes\n${other.map((s) => `- ${s}`).join('\n')}`);
  if (totalCommits > lines.length) {
    sections.push(`_Plus ${totalCommits - lines.length} earlier commit${totalCommits - lines.length === 1 ? '' : 's'}._`);
  }
  return sections.join('\n\n');
}

/**
 * @param {string} repoPath
 * @param {string[]} args
 * @returns {Promise<string>}
 */
async function runGit(repoPath, args) {
  const result = await execFileAsync('git', ['-C', repoPath, ...args], {
    encoding: 'utf8',
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: MAX_GIT_OUTPUT_BYTES,
    windowsHide: true
  });
  return String(result.stdout || '').trim();
}

/**
 * @param {string} appPath
 * @returns {Promise<{ ok: true, repoPath: string, remote: string } | { ok: false, error: string }>}
 */
async function getMainTrackingInfo(appPath) {
  const repoPath = await runGit(appPath, ['rev-parse', '--show-toplevel']);
  const branch = await runGit(repoPath, ['branch', '--show-current']);
  if (branch !== 'main') {
    return { ok: false, error: `Source updates are only available on the main branch (currently on "${branch || 'detached HEAD'}").` };
  }
  const remote = await runGit(repoPath, ['config', '--get', 'branch.main.remote']);
  const mergeRef = await runGit(repoPath, ['config', '--get', 'branch.main.merge']);
  if (!remote || remote === '.' || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(remote) || mergeRef !== 'refs/heads/main') {
    return { ok: false, error: 'The main branch must track a remote main branch before it can update.' };
  }
  return { ok: true, repoPath, remote };
}

/**
 * @param {string} appPath
 * @param {{ includeDetails?: boolean }} [opts]
 */
async function checkSourceUpdate(appPath, { includeDetails = false } = {}) {
  try {
    const tracking = await getMainTrackingInfo(appPath);
    if (!tracking.ok) return tracking;
    await runGit(tracking.repoPath, ['fetch', '--no-tags', tracking.remote, 'refs/heads/main']);
    const counts = await runGit(tracking.repoPath, ['rev-list', '--left-right', '--count', 'HEAD...FETCH_HEAD']);
    const [localOnly, remoteOnly] = counts.split(/\s+/).map(Number);
    const available = Number.isFinite(remoteOnly) && remoteOnly > 0 && localOnly === 0;
    if (!includeDetails) {
      return { ok: true, available };
    }
    let releaseNotes = '';
    let targetCommit = '';
    if (available) {
      const subjects = await runGit(tracking.repoPath, ['log', '--no-merges', '--format=%s', '-n', '25', 'HEAD..FETCH_HEAD']);
      targetCommit = (await runGit(tracking.repoPath, ['rev-parse', 'FETCH_HEAD'])).slice(0, 12);
      releaseNotes = formatCommitSubjectsAsNotes(subjects, remoteOnly);
    }
    return {
      ok: true,
      available,
      commitCount: available ? remoteOnly : 0,
      targetCommit,
      releaseNotes
    };
  } catch (err) {
    const e = /** @type {{ stderr?: string, message?: string }} */ (err || {});
    const detail = String(e.stderr || e.message || 'Unknown Git error').trim();
    return { ok: false, error: `Could not check the source checkout: ${detail}` };
  }
}

/**
 * @param {string} appPath
 */
async function updateSourceCheckout(appPath) {
  try {
    const tracking = await getMainTrackingInfo(appPath);
    if (!tracking.ok) return tracking;

    const status = await runGit(tracking.repoPath, ['status', '--porcelain', '--untracked-files=normal']);
    if (status) {
      return { ok: false, error: 'Commit or stash your local changes before updating from main.' };
    }

    const previousCommit = await runGit(tracking.repoPath, ['rev-parse', 'HEAD']);
    await runGit(tracking.repoPath, ['fetch', '--no-tags', tracking.remote, 'refs/heads/main']);
    await runGit(tracking.repoPath, ['merge', '--ff-only', 'FETCH_HEAD']);
    const currentCommit = await runGit(tracking.repoPath, ['rev-parse', 'HEAD']);

    return {
      ok: true,
      updated: previousCommit !== currentCommit,
      commit: currentCommit.slice(0, 12)
    };
  } catch (err) {
    const e = /** @type {{ stderr?: string, message?: string }} */ (err || {});
    const detail = String(e.stderr || e.message || 'Unknown Git error').trim();
    return { ok: false, error: `Could not update the source checkout: ${detail}` };
  }
}

module.exports = {
  parseSemver,
  compareSemver,
  isNewerVersion,
  decodeHtmlEntities,
  htmlToMarkdown,
  cleanReleaseMarkdown,
  normalizeReleaseNotes,
  pickReleaseAssetUrl,
  fetchLatestGithubRelease,
  formatCommitSubjectsAsNotes,
  checkSourceUpdate,
  updateSourceCheckout
};
