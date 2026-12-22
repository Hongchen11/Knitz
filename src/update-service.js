// @ts-check
'use strict';

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs');
const path = require('node:path');

const execFileAsync = promisify(execFile);
const MAX_GIT_OUTPUT_BYTES = 1024 * 1024;
const GIT_TIMEOUT_MS = 60_000;
const GITHUB_FETCH_TIMEOUT_MS = 15_000;
const MAX_RELEASE_NOTES_CHARS = 8_000;
const DEFAULT_GITHUB_REPO = 'hubforge-labs/Knitz';
const CURATED_NOTES_REL_PATH = 'docs/WHATS-NEW.md';
const DEFAULT_MAINTENANCE_SUMMARY = [
  '### Reliability & Maintenance',
  '- Behind-the-scenes stability and maintenance improvements to keep Knitz running smoothly.'
].join('\n');

const SKIP_SECTION_RE = /^\s*(?:install(?:ation)?|setup|checksums?|sha-?256|downloads?|verification|new\s+contributors?|contributors?|full\s+changelog|technical\s+(?:details|notes|changelog)|developer\s+(?:notes|changes)|for\s+developers|internal\s+changes|build\s*(?:&|and)\s*ci|ci\s*(?:&|and)\s*build|chores?|dependencies)\b/i;
const WHATS_CHANGED_HEADING_RE = /^what'?s\s+changed$/i;
const TECHNICAL_DETAILS_SUMMARY_RE = /\b(?:technical|developer|commit|checksum|sha-?256|full\s+changelog|pull\s+requests?|git\b|internal)\b/i;

const CONVENTIONAL_PREFIX_RE = /^(feat|feature|fix|bugfix|perf|performance|refactor|ui|ux|docs|doc|chore|ci|test|tests|build|style|types|deps|security|revert)(?:\(([^)]+)\))?!?:\s*(.+)$/i;
const INTERNAL_COMMIT_TYPES = new Set(['ci', 'chore', 'test', 'tests', 'build', 'style', 'types', 'deps', 'revert', 'docs', 'doc']);
const INTERNAL_COMMIT_SCOPES = new Set([
  'ci', 'build', 'deps', 'dependencies', 'types', 'typecheck', 'test', 'tests',
  'release', 'releases', 'repo', 'workflow', 'workflows', 'site', 'website',
  'docs', 'doc', 'readme', 'github', 'scripts', 'lint', 'meta'
]);

const INTERNAL_TEXT_RE = /\b(?:builder-debug\.yml|pull_request_target|artifact\s+filenames?|social\s+preview|og:url|social\s+card\s+metadata|readme\s+anchor|unit\s+tests?|typecheck|tsconfig|package-lock|eslint|github\s+actions?|ci\.yml|release\.yml|CODEOWNERS|SECURITY\.md|CODE_OF_CONDUCT|CONTRIBUTING\.md|skip\s+ci|contributors?\s+list|made\s+(?:their|his|her)\s+first\s+contribution|auto-create-failing-test-issues|dependabot)\b/i;
const BUMP_ONLY_RE = /^\s*(?:bump(?:ed)?\s+(?:app\s+)?version(?:\s+to)?\s+v?\d+\.\d+\.\d+[^\n]*|release\s+v?\d+\.\d+\.\d+\s*|v?\d+\.\d+\.\d+\s*)$/i;
const MERGE_COMMIT_RE = /^\s*merge\s+(?:pull\s+request|branch|remote-tracking\s+branch)\b/i;
const GITHUB_AUTO_ITEM_RE = /\bby\s+@[A-Za-z0-9_.-]+(?:\[bot\])?\s+in\s+(?:https?:\/\/github\.com\/|#\d+)|\bhttps?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/(?:pull|commit)\//i;

/** @type {Record<string, string>} */
const SCOPE_LABELS = {
  project: 'Projects',
  projects: 'Projects',
  handoff: 'Continue Your Work',
  handover: 'Continue Your Work',
  context: 'Continue Your Work',
  update: 'App Updates',
  updates: 'App Updates',
  updater: 'App Updates',
  agent: 'Agent Mode',
  'code-assist': 'Code Assist',
  codeassist: 'Code Assist',
  account: 'Accounts',
  accounts: 'Accounts',
  auth: 'Sign-In',
  oauth: 'Sign-In',
  sso: 'Sign-In',
  login: 'Sign-In',
  ui: 'Interface',
  ux: 'Interface',
  topbar: 'Top Bar',
  sidebar: 'Sidebar',
  settings: 'Settings',
  preferences: 'Settings',
  provider: 'AI Services',
  providers: 'AI Services',
  claude: 'Claude',
  chatgpt: 'ChatGPT',
  gemini: 'Gemini',
  deepseek: 'DeepSeek',
  qwen: 'Qwen',
  grok: 'Grok',
  security: 'Security & Privacy',
  perf: 'Performance',
  performance: 'Performance',
  network: 'Connection',
  connectivity: 'Connection',
  browser: 'Browser Sign-In',
  shortcuts: 'Keyboard Shortcuts',
  tray: 'System Tray',
  window: 'App Window'
};

/** @type {Array<[RegExp, string | ((...args: any[]) => string)]>} */
const TECHNICAL_TERM_REPLACEMENTS = [
  [/\brestore\s+SSE\s+capture\s+via\s+postMessage\b/gi, 'fixed saving live AI responses reliably'],
  [/\bSSE\s+capture\s+via\s+postMessage\b/gi, 'reliable saving of live AI responses'],
  [/\bSSE\s+capture\b/gi, 'saving live AI responses'],
  [/\bvia\s+postMessage\b/gi, 'between the app and AI chat'],
  [/\bpostMessage\b/gi, 'in-app messaging'],
  [/\bSSE\b/g, 'live AI responses'],
  [/\bWebContentsView\b/gi, 'AI chat view'],
  [/\bwebview\b/gi, 'AI chat view'],
  [/\bpreload(?:\s+script)?\b/gi, 'AI page integration'],
  [/\bIPC(?:\s+channels?)?\b/g, 'internal app communication'],
  [/\bOAuth(?:\s+popup)?\b/gi, 'browser sign-in'],
  [/\bDOM\s+selectors?\b/gi, 'AI website layout detection'],
  [/\bselectors?\b/gi, 'AI website layout detection'],
  [/\bcooldown\s+clear\b/gi, 'resetting an account wait timer'],
  [/\bcooldown\b/gi, 'account wait timer'],
  [/\bguard\s+null\s+([a-z0-9 _-]+?)(?=\s+(?:during|when|on|in|after|before)\b|$)/gi, 'prevent an error with missing $1'],
  [/\bnull\s+(?:check|guard|pointer|reference)\b/gi, 'missing data error'],
  [/\bunmount\b/gi, 'cleanly close'],
  [/\btopbar\b/gi, 'top bar'],
  [/\bin-app\s+update\s+prompt\s+with\s+release\s+notes\b/gi, 'an in-app update window that shows what is new before updating'],
  [/\bupdate\s+prompt\b/gi, 'update window'],
  [/\brelease\s+notes\s+prompt\b/gi, 'update summary window'],
  [/\brelease\s+notes\b/gi, 'update summary'],
  [/\bchangelog\b/gi, 'update summary'],
  [/\bmodal\b/gi, 'window'],
  [/\bhandover\b/gi, 'work handoff'],
  [/\bstartup\s+race\b/gi, 'startup timing issue'],
  [/\brace\s+condition\b/gi, 'timing issue'],
  [/\bfast-forward(?:s|ing|ed)?\b/gi, 'update'],
  [/\bworktree\b/gi, 'app folder'],
  [/\bSemVer\b/gi, 'version numbers'],
  [/\bPowerShell\s+UTF-8\s+output\b/gi, 'text display for international characters in Windows commands'],
  [/\bUTF-8\s+output\b/gi, 'text display for international characters'],
  [/\s*\(\d+\/\d+\s+row\)/gi, ''],
  [/\bUI\b/g, 'interface'],
  [/\bUX\b/g, 'experience']
];

/** @type {Array<[RegExp, string]>} */
const IMPERATIVE_VERB_MAP = [
  [/^add\s+/i, 'Added '],
  [/^fix\s+/i, 'Fixed '],
  [/^prevent\s+/i, 'Prevented '],
  [/^restore\s+/i, 'Restored '],
  [/^keep\s+/i, 'Kept '],
  [/^simplify\s+/i, 'Simplified '],
  [/^improve\s+/i, 'Improved '],
  [/^speed\s+up\s+/i, 'Sped up '],
  [/^center\s+/i, 'Centered '],
  [/^remove\s+/i, 'Removed '],
  [/^update\s+/i, 'Updated '],
  [/^allow\s+/i, 'Allowed '],
  [/^support\s+/i, 'Added support for '],
  [/^show\s+/i, 'Now shows '],
  [/^hide\s+/i, 'Now hides '],
  [/^enable\s+/i, 'Enabled '],
  [/^disable\s+/i, 'Disabled '],
  [/^scope\s+/i, 'Scoped '],
  [/^use\s+/i, 'Now uses '],
  [/^cleanly\s+close\s+/i, 'Cleanly closes '],
  [/^rename\s+/i, 'Renamed '],
  [/^replace\s+/i, 'Replaced '],
  [/^move\s+/i, 'Moved '],
  [/^make\s+/i, 'Made '],
  [/^ensure\s+/i, 'Ensured '],
  [/^preserve\s+/i, 'Preserved '],
  [/^handle\s+/i, 'Improved handling for '],
  [/^guard\s+/i, 'Prevented issues with ']
];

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
 * Classify how significant an incoming update is compared to the installed version.
 * - 'major': breaking / flagship release (X.0.0)
 * - 'minor': feature release (x.Y.0)
 * - 'patch': bugfix / minor patch (x.y.Z or commit-only source update with same X.Y)
 * - 'none':  not newer
 * @param {string} currentVersion
 * @param {string | null | undefined} targetVersion
 * @returns {'major' | 'minor' | 'patch' | 'none'}
 */
function classifyUpdateImpact(currentVersion, targetVersion) {
  const cur = parseSemver(currentVersion);
  const tgt = parseSemver(targetVersion || '');
  if (!cur) return 'patch';
  if (!tgt) return 'patch';
  const cmp = compareSemver(targetVersion || '', currentVersion);
  if (cmp === null || cmp < 0) return 'none';
  if (cmp === 0) return 'patch';
  if (tgt.major > cur.major) return 'major';
  if (tgt.minor > cur.minor) return 'minor';
  return 'patch';
}

/**
 * Decide whether an update should auto-open the update modal on its own.
 * Minor patches (`2.1.0 -> 2.1.1` or same-minor hotfixes) stay quiet so users are never
 * spammed with popups; users can still apply them anytime from the sidebar or Settings.
 * @param {{ available?: boolean, skipped?: boolean, state?: string, updateImpact?: string, isSilentPatch?: boolean, currentVersion?: string, version?: string | null }} status
 * @returns {boolean}
 */
function shouldAutoPromptUpdate(status) {
  if (!status || !status.available || status.skipped) return false;
  if (!['downloaded', 'available', 'manual'].includes(String(status.state || ''))) return false;
  if (status.isSilentPatch === true) return false;
  const impact = status.updateImpact || classifyUpdateImpact(status.currentVersion || '', status.version || '');
  return impact === 'major' || impact === 'minor';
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
 * Strip technical `<details>` blocks (e.g., collapsible developer/commit/checksum sections).
 * @param {string} text
 * @returns {string}
 */
function stripTechnicalDetailsBlocks(text) {
  return String(text || '').replace(/<details\b[^>]*>([\s\S]*?)<\/details>/gi, (whole, inner) => {
    const summaryMatch = /<summary\b[^>]*>([\s\S]*?)<\/summary>/i.exec(inner);
    const summaryText = summaryMatch ? summaryMatch[1].replace(/<[^>]+>/g, '').trim() : '';
    if (!summaryText || TECHNICAL_DETAILS_SUMMARY_RE.test(summaryText)) {
      return '';
    }
    return whole;
  });
}

/**
 * Convert HTML release notes (e.g. from electron-updater's GitHub Atom feed) into clean Markdown.
 * @param {string} html
 * @returns {string}
 */
function htmlToMarkdown(html) {
  let s = stripTechnicalDetailsBlocks(String(html || ''));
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
 * Strip GitHub PR attributions, issue/PR numbers, commit hashes, CI flags, and version-bump tails.
 * @param {string} text
 * @returns {string}
 */
function stripGithubMetadata(text) {
  let s = String(text || '').trim();
  // Convert markdown links to their readable text, dropping pure PR/commit URL links
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/github\.com\/[^)]+)\)/gi, (_, label) => {
    if (/^(?:#\d+|[0-9a-f]{7,40}|https?:\/\/)/i.test(label.trim())) return '';
    return label;
  });
  // Remove "by @user in https://github.com/..." or "by @user in #123"
  s = s.replace(/\s+by\s+@[A-Za-z0-9_.-]+(?:\[bot\])?(?:\s+in\s+(?:https?:\/\/\S+|#\d+))?/gi, '');
  // Remove standalone "in https://github.com/owner/repo/pull/123" or ".../commit/abc1234"
  s = s.replace(/\s+in\s+https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/(?:pull|issues|commit)\/\S+/gi, '');
  // Remove bare GitHub PR/commit/compare URLs
  s = s.replace(/\s*https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/(?:pull|issues|commit|compare)\/\S+/gi, '');
  // Remove CI tags like [skip ci]
  s = s.replace(/\s*\[(?:skip\s+ci|ci\s+skip|skip\s+actions?)\]/gi, '');
  // Remove PR / issue number parentheticals like (#101), (#101, #102), [#101]
  s = s.replace(/\s*[([]\s*#\d+(?:\s*,\s*#\d+)*\s*[)\]]/g, '');
  // Remove commit hash parentheticals like (7ebee36) or ([7ebee36])
  s = s.replace(/\s*\(\s*\[?[0-9a-f]{7,12}\]?\s*\)/gi, '');
  // Remove trailing version bump phrases like ", and bump to 1.3.2" or "and bump version to v1.3.2"
  s = s.replace(/(?:,\s*and|\s+and|,)\s+bump(?:ed)?(?:\s+version)?\s+to\s+v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\b/gi, '');
  // Clean stray trailing punctuation left over from removals
  s = s.replace(/\s{2,}/g, ' ').replace(/\s+([,.;:!?])/g, '$1').replace(/,\s*$/, '').trim();
  return s;
}

/**
 * Determine if a commit/PR subject line is purely internal/developer maintenance.
 * @param {string} rawLine
 * @returns {boolean}
 */
function isInternalChangeLine(rawLine) {
  const cleaned = stripGithubMetadata(rawLine);
  if (!cleaned) return true;
  if (BUMP_ONLY_RE.test(cleaned) || MERGE_COMMIT_RE.test(cleaned)) return true;
  if (INTERNAL_TEXT_RE.test(cleaned)) return true;

  const m = CONVENTIONAL_PREFIX_RE.exec(cleaned);
  if (m) {
    const type = m[1].toLowerCase();
    const scope = (m[2] || '').trim().toLowerCase();
    const body = m[3].trim();
    if (!body || BUMP_ONLY_RE.test(body)) return true;
    if (scope && INTERNAL_COMMIT_SCOPES.has(scope)) return true;
    if (INTERNAL_COMMIT_TYPES.has(type)) {
      // Allow genuinely user-visible app renames or explicit user-facing announcements
      if (type === 'chore' && /\brename\s+the\s+app\b/i.test(body)) return false;
      return true;
    }
  }
  return false;
}

/**
 * Translate technical commit shorthand into clear, plain-language prose.
 * @param {string} text
 * @returns {string}
 */
function humanizeTechnicalText(text) {
  let s = String(text || '').trim();
  for (const [pattern, replacement] of TECHNICAL_TERM_REPLACEMENTS) {
    s = typeof replacement === 'function' ? s.replace(pattern, replacement) : s.replace(pattern, replacement);
  }
  s = s.replace(/\s{2,}/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim();

  // Fix awkward double-verb joins like "fixed ... , keep ..." -> "fixed ... and kept ..."
  s = s.replace(/,\s+keep\s+/i, ' and kept ');
  s = s.replace(/,\s+fix\s+/i, ', fixed ');
  s = s.replace(/\band\s+scope\s+/i, 'and scoped ');

  // Convert leading imperative verb to natural past/present wording
  for (const [verbRe, natural] of IMPERATIVE_VERB_MAP) {
    if (verbRe.test(s)) {
      s = s.replace(verbRe, natural);
      break;
    }
  }

  // Capitalize first letter (without mangling brand names or already-cased words)
  if (/^[a-z]/.test(s)) {
    s = s.charAt(0).toUpperCase() + s.slice(1);
  }
  if (s && !/[.!?…]$/.test(s)) {
    s += '.';
  }
  return s;
}

/**
 * Convert a single raw commit subject or GitHub PR bullet into a categorized, user-friendly bullet.
 * Returns `null` when the change is purely internal/developer-only.
 * @param {string} rawLine
 * @param {'new' | 'improvement' | 'fix'} [defaultCategory]
 * @returns {{ category: 'new' | 'improvement' | 'fix', text: string } | null}
 */
function transformCommitLineForUser(rawLine, defaultCategory = 'improvement') {
  if (isInternalChangeLine(rawLine)) return null;
  const cleaned = stripGithubMetadata(rawLine);
  if (!cleaned) return null;

  let category = defaultCategory;
  let scopeLabel = '';
  let body = cleaned;

  const m = CONVENTIONAL_PREFIX_RE.exec(cleaned);
  if (m) {
    const kind = m[1].toLowerCase();
    const rawScope = (m[2] || '').trim().toLowerCase();
    body = m[3].trim();
    if (kind === 'feat' || kind === 'feature') category = 'new';
    else if (kind === 'fix' || kind === 'bugfix' || kind === 'security') category = 'fix';
    else category = 'improvement';

    if (rawScope && SCOPE_LABELS[rawScope]) {
      scopeLabel = SCOPE_LABELS[rawScope];
    }
  }

  const humanized = humanizeTechnicalText(body);
  if (!humanized) return null;

  const alreadyStartsWithScope = scopeLabel
    && new RegExp(`^\\*?\\*?${scopeLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(humanized);
  const text = scopeLabel && !alreadyStartsWithScope
    ? `**${scopeLabel}:** ${humanized}`
    : humanized;

  return { category, text };
}

/**
 * Map a section heading to a user-friendly category or heading title.
 * @param {string} headingTitle
 * @returns {{ category: 'new' | 'improvement' | 'fix' | null, cleanTitle: string }}
 */
function normalizeSectionHeading(headingTitle) {
  const title = String(headingTitle || '').trim();
  if (/^(?:what'?s\s+new|new\s+features?|features?|highlights?)$/i.test(title)) {
    return { category: 'new', cleanTitle: "What's New" };
  }
  if (/^(?:fixes?\s*(?:&|and)\s*patches?|bug\s*fixes?|fixes?|patches?|security(?:\s+fixes?)?)$/i.test(title)) {
    return { category: 'fix', cleanTitle: 'Bug Fixes' };
  }
  if (/^(?:improvements?(?:\s*(?:&|and)\s*other\s+changes?)?|enhancements?|other\s+changes?|changes?)$/i.test(title)) {
    return { category: 'improvement', cleanTitle: 'Improvements' };
  }
  return { category: null, cleanTitle: title };
}

/**
 * Detect whether a markdown body looks primarily like GitHub auto-generated PR / commit notes.
 * @param {string[]} lines
 * @returns {boolean}
 */
function looksLikeGithubAutoNotes(lines) {
  let bulletCount = 0;
  let commitOrGhCount = 0;
  let hasWhatsChanged = false;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (/^#{1,6}\s+what'?s\s+changed$/i.test(trimmed)) {
      hasWhatsChanged = true;
      continue;
    }
    const bullet = /^[-*•]\s+(.+)$/.exec(trimmed);
    if (!bullet) continue;
    bulletCount += 1;
    const item = bullet[1].trim();
    if (CONVENTIONAL_PREFIX_RE.test(item) || GITHUB_AUTO_ITEM_RE.test(item) || INTERNAL_TEXT_RE.test(item)) {
      commitOrGhCount += 1;
    }
  }
  if (bulletCount === 0) return false;
  return commitOrGhCount > 0 && (hasWhatsChanged || commitOrGhCount >= Math.ceil(bulletCount * 0.4));
}

/**
 * Extract an explicit `<!-- user-notes:start --> ... <!-- user-notes:end -->` block if present.
 * @param {string} text
 * @returns {string | null}
 */
function extractExplicitUserNotes(text) {
  const m = /<!--\s*user-notes[:-]start\s*-->([\s\S]*?)<!--\s*user-notes[:-]end\s*-->/i.exec(String(text || ''));
  return m ? m[1].trim() : null;
}

/**
 * Render categorized user-friendly bullets into clean Markdown sections.
 * @param {{ newItems: string[], improvements: string[], fixes: string[] }} buckets
 * @param {{ hadFilteredInternal?: boolean, extraNote?: string }} [opts]
 * @returns {string}
 */
function renderUserFriendlySections({ newItems, improvements, fixes }, { hadFilteredInternal = false, extraNote = '' } = {}) {
  const dedupe = (arr) => {
    const seen = new Set();
    /** @type {string[]} */
    const out = [];
    for (const item of arr) {
      const key = item.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  };

  const uniqueNew = dedupe(newItems);
  const uniqueImprovements = dedupe(improvements);
  const uniqueFixes = dedupe(fixes);

  const sections = [];
  if (uniqueNew.length) {
    sections.push(`### What's New\n${uniqueNew.map((s) => `- ${s}`).join('\n')}`);
  }
  if (uniqueImprovements.length) {
    sections.push(`### Improvements\n${uniqueImprovements.map((s) => `- ${s}`).join('\n')}`);
  }
  if (uniqueFixes.length) {
    sections.push(`### Bug Fixes\n${uniqueFixes.map((s) => `- ${s}`).join('\n')}`);
  }
  if (sections.length === 0 && hadFilteredInternal) {
    sections.push(DEFAULT_MAINTENANCE_SUMMARY);
  }
  if (extraNote) {
    sections.push(extraNote);
  }
  return sections.join('\n\n').trim();
}

/**
 * Strip download/checksum/GitHub boilerplate sections and transform raw PR/commit notes
 * into clear, non-technical, user-first Markdown.
 * @param {string} markdown
 * @returns {string}
 */
function cleanReleaseMarkdown(markdown) {
  const explicitBlock = extractExplicitUserNotes(markdown);
  const sourceText = stripTechnicalDetailsBlocks(explicitBlock !== null ? explicitBlock : String(markdown || ''))
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\r\n?/g, '\n');

  const rawLines = sourceText.split('\n');

  // If the author wrote a human summary above an auto-generated "## What's Changed" dump,
  // prefer the author's curated summary and drop the raw GitHub PR dump.
  const whatsChangedIdx = rawLines.findIndex((l) => /^#{1,6}\s+what'?s\s+changed$/i.test(l.trim()));
  let effectiveLines = rawLines;
  if (whatsChangedIdx > 0) {
    const before = rawLines.slice(0, whatsChangedIdx).filter((l) => l.trim() && !/^---+$/.test(l.trim()));
    const after = rawLines.slice(whatsChangedIdx);
    if (before.length > 0 && looksLikeGithubAutoNotes(after)) {
      effectiveLines = rawLines.slice(0, whatsChangedIdx);
    }
  }

  // First pass: strip skipped sections and boilerplate lines
  /** @type {string[]} */
  const filteredLines = [];
  let skippingLevel = 0;

  for (const rawLine of effectiveLines) {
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
      if (WHATS_CHANGED_HEADING_RE.test(title)) {
        continue;
      }
      filteredLines.push(`${heading[1]} ${title}`);
      continue;
    }
    if (skippingLevel > 0) continue;
    if (/^\*\*full changelog\*\*/i.test(trimmed) || /^full changelog:/i.test(trimmed)) continue;
    filteredLines.push(rawLine.replace(/[ \t]+$/g, ''));
  }

  // If this looks like GitHub auto-generated commit/PR notes, transform into user-first sections
  if (looksLikeGithubAutoNotes(filteredLines)) {
    /** @type {string[]} */
    const newItems = [];
    /** @type {string[]} */
    const improvements = [];
    /** @type {string[]} */
    const fixes = [];
    /** @type {string[]} */
    const introParagraphs = [];
    let currentCategory = /** @type {'new' | 'improvement' | 'fix'} */ ('improvement');
    let sawHeadingOrBullet = false;
    let hadFilteredInternal = false;

    for (const rawLine of filteredLines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed);
      if (heading) {
        sawHeadingOrBullet = true;
        const { category } = normalizeSectionHeading(heading[2]);
        if (category) currentCategory = category;
        continue;
      }
      const bullet = /^[-*•]\s+(.+)$/.exec(trimmed);
      if (bullet) {
        sawHeadingOrBullet = true;
        const transformed = transformCommitLineForUser(bullet[1], currentCategory);
        if (!transformed) {
          hadFilteredInternal = true;
          continue;
        }
        if (transformed.category === 'new') newItems.push(transformed.text);
        else if (transformed.category === 'fix') fixes.push(transformed.text);
        else improvements.push(transformed.text);
        continue;
      }
      if (!sawHeadingOrBullet && !INTERNAL_TEXT_RE.test(trimmed)) {
        const cleanIntro = stripGithubMetadata(trimmed);
        if (cleanIntro) introParagraphs.push(cleanIntro);
      }
    }

    const body = renderUserFriendlySections({ newItems, improvements, fixes }, { hadFilteredInternal });
    let combined = [introParagraphs.join('\n\n'), body].filter(Boolean).join('\n\n').trim();
    if (combined.length > MAX_RELEASE_NOTES_CHARS) {
      combined = `${combined.slice(0, MAX_RELEASE_NOTES_CHARS - 1).trimEnd()}…`;
    }
    return combined;
  }

  // Otherwise, preserve human-written release notes while gently cleaning GitHub metadata
  const out = [];
  for (const rawLine of filteredLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      out.push('');
      continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (heading) {
      const { cleanTitle } = normalizeSectionHeading(heading[2]);
      out.push(`${heading[1]} ${cleanTitle}`);
      continue;
    }
    const bullet = /^(\s*)([-*•])\s+(.+)$/.exec(rawLine);
    if (bullet) {
      const indent = bullet[1];
      const itemText = bullet[3];
      if (CONVENTIONAL_PREFIX_RE.test(itemText) || GITHUB_AUTO_ITEM_RE.test(itemText)) {
        const transformed = transformCommitLineForUser(itemText, 'improvement');
        if (transformed) out.push(`${indent}- ${transformed.text}`);
        continue;
      }
      const cleanedItem = stripGithubMetadata(itemText);
      if (cleanedItem && !INTERNAL_TEXT_RE.test(cleanedItem)) {
        out.push(`${indent}- ${cleanedItem}`);
      }
      continue;
    }
    const cleanedLine = stripGithubMetadata(rawLine);
    if (cleanedLine) out.push(cleanedLine);
  }

  let cleaned = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (cleaned.length > MAX_RELEASE_NOTES_CHARS) {
    cleaned = `${cleaned.slice(0, MAX_RELEASE_NOTES_CHARS - 1).trimEnd()}…`;
  }
  return cleaned;
}

/**
 * Clean a release title so raw commit messages or redundant version numbers never appear in the modal.
 * @param {unknown} rawName
 * @param {string} [version]
 * @returns {string}
 */
function sanitizeReleaseName(rawName, version = '') {
  const raw = typeof rawName === 'string' ? rawName.trim() : '';
  if (!raw) return '';
  if (CONVENTIONAL_PREFIX_RE.test(raw) || INTERNAL_TEXT_RE.test(raw)) return '';
  if (/\bcommits?\s+on\s+\S+/i.test(raw)) return '';

  let cleaned = stripGithubMetadata(raw);
  // Strip redundant leading version prefix like "v1.3.1 — " or "Knitz v1.3.1 - "
  cleaned = cleaned.replace(/^(?:knitz\s+)?v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\s*[\u2014\u2013\-:]\s*|\s*$)/i, '').trim();
  if (!cleaned) return '';
  if (version && cleaned.replace(/^v/i, '') === String(version).replace(/^v/i, '')) return '';
  if (/^v?\d+\.\d+\.\d+$/i.test(cleaned)) return '';
  return cleaned;
}

/**
 * Normalize `electron-updater` or GitHub REST release notes into safe, user-friendly Markdown.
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
  const looksLikeHtml = /<(?:h[1-6]|ul|ol|li|p|div|br|strong|b|code|tt|a|blockquote|table|section|hr|details)\b/i.test(rawNotes);
  const markdown = looksLikeHtml ? htmlToMarkdown(rawNotes) : rawNotes;
  return cleanReleaseMarkdown(markdown);
}

/**
 * Extract curated plain-English release notes from a `WHATS-NEW.md` document for versions
 * strictly newer than `fromVersion` (and up to `toVersion`, if provided).
 * @param {string} markdown
 * @param {{ fromVersion?: string, toVersion?: string, includeUnreleased?: boolean }} [opts]
 * @returns {string}
 */
function extractCuratedReleaseNotes(markdown, { fromVersion = '', toVersion = '', includeUnreleased = false } = {}) {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
  /** @type {Array<{ version: string, isUnreleased: boolean, body: string[] }>} */
  const entries = [];
  /** @type {{ version: string, isUnreleased: boolean, body: string[] } | null} */
  let current = null;

  for (const line of lines) {
    const h2 = /^##\s+(.+)$/.exec(line.trim());
    if (h2) {
      const title = h2[1].trim();
      const verMatch = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/i.exec(title);
      if (verMatch) {
        current = { version: verMatch[1], isUnreleased: false, body: [] };
        entries.push(current);
      } else if (/^unreleased\b/i.test(title)) {
        current = { version: '', isUnreleased: true, body: [] };
        entries.push(current);
      } else {
        current = null;
      }
      continue;
    }
    if (current) {
      current.body.push(line);
    }
  }

  /** @type {Array<{ ver: string, note: string }>} */
  const matched = [];
  for (const entry of entries) {
    const bodyMd = cleanReleaseMarkdown(entry.body.join('\n'));
    if (!bodyMd) continue;
    if (entry.isUnreleased) {
      if (includeUnreleased) matched.push({ ver: '', note: bodyMd });
      continue;
    }
    if (fromVersion && !isNewerVersion(entry.version, fromVersion)) continue;
    if (toVersion && isNewerVersion(entry.version, toVersion)) continue;
    matched.push({ ver: entry.version, note: bodyMd });
  }

  if (matched.length === 0) return '';
  if (matched.length === 1) return matched[0].note;
  return matched
    .map(({ ver, note }) => (ver ? `## v${ver}\n${note}` : note))
    .join('\n\n')
    .trim();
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
      return { ok: false, error: `Update service returned HTTP ${res.status}.` };
    }
    const data = /** @type {Record<string, any>} */ (await res.json());
    if (!data || typeof data !== 'object' || data.draft || data.prerelease) {
      return { ok: false, error: 'No stable update metadata found.' };
    }
    const rawTag = String(data.tag_name || '').trim();
    const parsed = parseSemver(rawTag);
    if (!parsed) {
      return { ok: false, error: `Latest version tag "${rawTag}" is not a valid version number.` };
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
      releaseName: sanitizeReleaseName(data.name, version),
      releaseDate: typeof data.published_at === 'string' ? data.published_at : '',
      releaseNotes: normalizeReleaseNotes(data.body || ''),
      downloadUrl,
      releaseUrl
    };
  } catch (err) {
    const msg = err && typeof err === 'object' && 'message' in err ? String(err.message) : String(err);
    return { ok: false, error: `Could not reach the update service: ${msg}` };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Convert raw incoming commit subjects into user-first, plain-language update notes.
 * Purely internal/CI/build/chore commits are filtered out instead of shown to everyday users.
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
  const newItems = [];
  /** @type {string[]} */
  const improvements = [];
  /** @type {string[]} */
  const fixes = [];
  let hadFilteredInternal = false;

  for (const subject of lines) {
    const transformed = transformCommitLineForUser(subject, 'improvement');
    if (!transformed) {
      hadFilteredInternal = true;
      continue;
    }
    if (transformed.category === 'new') newItems.push(transformed.text);
    else if (transformed.category === 'fix') fixes.push(transformed.text);
    else improvements.push(transformed.text);
  }

  const extraNote = totalCommits > lines.length && (newItems.length + improvements.length + fixes.length) > 0
    ? '_Plus additional behind-the-scenes improvements and fixes._'
    : '';
  return renderUserFriendlySections({ newItems, improvements, fixes }, { hadFilteredInternal, extraNote });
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
 * @param {string} repoPath
 * @param {string} revPath
 * @returns {Promise<string>}
 */
async function readGitFileOptional(repoPath, revPath) {
  try {
    return await runGit(repoPath, ['show', revPath]);
  } catch (_) {
    return '';
  }
}

/**
 * @param {string} repoPath
 * @returns {string}
 */
function readLocalPackageVersion(repoPath) {
  try {
    const raw = fs.readFileSync(path.join(repoPath, 'package.json'), 'utf8');
    const pkg = JSON.parse(raw);
    return typeof pkg.version === 'string' && parseSemver(pkg.version) ? pkg.version.trim() : '';
  } catch (_) {
    return '';
  }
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
    let targetVersion = '';
    if (available) {
      targetCommit = (await runGit(tracking.repoPath, ['rev-parse', 'FETCH_HEAD'])).slice(0, 12);

      // Check whether the incoming update bumps package.json to a newer version
      const localVersion = readLocalPackageVersion(tracking.repoPath);
      const remotePkgRaw = await readGitFileOptional(tracking.repoPath, 'FETCH_HEAD:package.json');
      if (remotePkgRaw) {
        try {
          const remotePkg = JSON.parse(remotePkgRaw);
          if (typeof remotePkg.version === 'string' && parseSemver(remotePkg.version)) {
            const candidate = remotePkg.version.trim();
            if (!localVersion || isNewerVersion(candidate, localVersion)) {
              targetVersion = candidate;
            }
          }
        } catch (_) { /* ignore malformed remote package.json */ }
      }

      // Prefer curated user-facing release notes from docs/WHATS-NEW.md when updated
      const remoteWhatsNew = await readGitFileOptional(tracking.repoPath, `FETCH_HEAD:${CURATED_NOTES_REL_PATH}`);
      if (remoteWhatsNew) {
        if (targetVersion && localVersion && isNewerVersion(targetVersion, localVersion)) {
          releaseNotes = extractCuratedReleaseNotes(remoteWhatsNew, {
            fromVersion: localVersion,
            toVersion: targetVersion,
            includeUnreleased: false
          });
        } else {
          const localWhatsNew = await readGitFileOptional(tracking.repoPath, `HEAD:${CURATED_NOTES_REL_PATH}`);
          if (remoteWhatsNew !== localWhatsNew) {
            releaseNotes = extractCuratedReleaseNotes(remoteWhatsNew, {
              fromVersion: localVersion,
              includeUnreleased: true
            });
          }
        }
      }

      // Fall back to user-friendly summary of incoming changes
      if (!releaseNotes) {
        const subjects = await runGit(tracking.repoPath, ['log', '--no-merges', '--format=%s', '-n', '25', 'HEAD..FETCH_HEAD']);
        releaseNotes = formatCommitSubjectsAsNotes(subjects, remoteOnly);
      }
    }
    return {
      ok: true,
      available,
      commitCount: available ? remoteOnly : 0,
      targetCommit,
      targetVersion,
      releaseNotes
    };
  } catch (err) {
    const e = /** @type {{ stderr?: string, message?: string }} */ (err || {});
    const detail = String(e.stderr || e.message || 'Unknown Git error').trim();
    return { ok: false, error: `Could not check for updates: ${detail}` };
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
    return { ok: false, error: `Could not install the update: ${detail}` };
  }
}

module.exports = {
  parseSemver,
  compareSemver,
  isNewerVersion,
  classifyUpdateImpact,
  shouldAutoPromptUpdate,
  decodeHtmlEntities,
  htmlToMarkdown,
  stripGithubMetadata,
  humanizeTechnicalText,
  sanitizeReleaseName,
  cleanReleaseMarkdown,
  normalizeReleaseNotes,
  extractCuratedReleaseNotes,
  pickReleaseAssetUrl,
  fetchLatestGithubRelease,
  formatCommitSubjectsAsNotes,
  checkSourceUpdate,
  updateSourceCheckout
};
