// @ts-check
'use strict';

/**
 * Builds strictly sanitized DOM-breakage diagnostic reports when an AI provider updates its
 * website layout and Knitz selectors stop matching.
 *
 * Privacy guarantee: reports NEVER include user prompts, assistant replies, account names,
 * email addresses, cookies, tokens, query parameters, or conversation IDs.
 */

const crypto = require('node:crypto');

const GITHUB_NEW_ISSUE_BASE = 'https://github.com/hubforge-labs/Knitz/issues/new';
const EMAIL_SCRUB_RE = /[^\s@<>()"',;:]+@[^\s@<>()"',;:]+\.[^\s@<>()"',;:]{2,}/g;
const LONG_ID_SEGMENT_RE = /^(?:[0-9a-f]{8}-[0-9a-f-]{27}|[A-Za-z0-9_-]{10,}|\d{4,})$/;
const ALLOWED_STAGES = new Set(['composer', 'send', 'stream', 'thinking-toggle', 'page-health']);
const ALLOWED_SELECTOR_NAMES = new Set([
  'composer',
  'sendButton',
  'stopButton',
  'assistantContainer',
  'assistantMessage',
  'userMessage',
  'thinkingToggle'
]);

/**
 * Convert a provider URL into a safe, anonymized origin + path pattern with query/hash stripped
 * and conversation IDs replaced with `:id`.
 * @param {string} rawUrl
 * @returns {string}
 */
function sanitizeDiagnosticUrlPattern(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '(unknown)';
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '(non-http)';
    const segments = u.pathname
      .split('/')
      .filter(Boolean)
      .slice(0, 6)
      .map((seg) => (LONG_ID_SEGMENT_RE.test(seg) ? ':id' : seg.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 24)));
    const safePath = segments.length > 0 ? `/${segments.join('/')}` : '/';
    return `${u.hostname.toLowerCase()}${safePath}`;
  } catch (_) {
    return '(invalid-url)';
  }
}

/**
 * Scrub accidental emails or overly long strings from a short diagnostic token.
 * @param {unknown} value
 * @param {number} [maxLen]
 * @returns {string}
 */
function scrubDiagnosticToken(value, maxLen = 80) {
  const clean = String(value || '')
    .replace(EMAIL_SCRUB_RE, '[redacted-email]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
  return clean.slice(0, maxLen);
}

/**
 * Construct a safe, user-inspectable DOM breakage report and pre-filled GitHub issue link.
 * @param {{
 *   providerId?: string,
 *   providerName?: string,
 *   appVersion?: string,
 *   platform?: string,
 *   arch?: string,
 *   stage?: string,
 *   missingSelectors?: string[],
 *   rawUrl?: string,
 *   now?: number
 * }} input
 */
function buildDomIssueReport(input = {}) {
  const providerId = scrubDiagnosticToken(input.providerId || 'unknown', 24).toLowerCase() || 'unknown';
  const providerName = scrubDiagnosticToken(input.providerName || providerId, 32) || 'AI Provider';
  const appVersion = scrubDiagnosticToken(input.appVersion || '0.0.0', 24);
  const platform = scrubDiagnosticToken(input.platform || process.platform, 20);
  const arch = scrubDiagnosticToken(input.arch || process.arch, 16);
  const rawStage = scrubDiagnosticToken(input.stage || 'page-health', 24).toLowerCase();
  const stage = ALLOWED_STAGES.has(rawStage) ? rawStage : 'page-health';
  const pagePattern = sanitizeDiagnosticUrlPattern(input.rawUrl || '');
  const createdAt = Number.isFinite(input.now) ? Number(input.now) : Date.now();
  const isoDate = new Date(createdAt).toISOString().slice(0, 10);

  const rawMissing = Array.isArray(input.missingSelectors) ? input.missingSelectors : [];
  const missingSelectors = [...new Set(
    rawMissing
      .map((s) => String(s || '').trim())
      .filter((s) => ALLOWED_SELECTOR_NAMES.has(s))
  )];
  if (missingSelectors.length === 0) {
    if (stage === 'composer') missingSelectors.push('composer');
    else if (stage === 'send') missingSelectors.push('sendButton');
    else if (stage === 'stream') missingSelectors.push('assistantMessage');
    else if (stage === 'thinking-toggle') missingSelectors.push('thinkingToggle');
  }

  const missingLabel = missingSelectors.length > 0 ? missingSelectors.join(', ') : 'layout selectors';
  const title = `[Layout Change] ${providerName} selector mismatch (${missingLabel})`;

  const diagnosticsLines = [
    `Provider: ${providerName} (${providerId})`,
    `Knitz version: v${appVersion.replace(/^v/i, '')}`,
    `OS: ${platform} (${arch})`,
    `Failed step: ${stage}`,
    `Missing elements: ${missingLabel}`,
    `Page pattern: ${pagePattern}`,
    `Detected on: ${isoDate}`
  ];
  const diagnosticsBlock = diagnosticsLines.join('\n');

  const issueBody = [
    '### What happened',
    `${providerName} updated its page layout and Knitz could not locate \`${missingLabel}\` during \`${stage}\`.`,
    '',
    '### Safe diagnostics (auto-filled by Knitz — no chat text, emails, or account data)',
    '```text',
    diagnosticsBlock,
    '```'
  ].join('\n');

  const params = new URLSearchParams({
    template: 'bug_report.yml',
    title,
    body: issueBody
  });
  const githubIssueUrl = `${GITHUB_NEW_ISSUE_BASE}?${params.toString()}`;

  const summaryText = `${providerName} changed its website layout, so Knitz couldn't find the ${
    stage === 'composer' ? 'message box'
      : stage === 'send' ? 'Send button'
        : stage === 'stream' ? 'reply area'
          : 'page controls'
  }. You can open a helper window right away to continue chatting, or send this one-click report so we can update Knitz.`;

  return {
    id: `domrep_${crypto.randomBytes(4).toString('hex')}`,
    providerId,
    providerName,
    appVersion,
    platform,
    arch,
    stage,
    missingSelectors,
    pagePattern,
    title,
    summaryText,
    diagnosticsBlock,
    githubIssueUrl,
    createdAt
  };
}

module.exports = {
  sanitizeDiagnosticUrlPattern,
  scrubDiagnosticToken,
  buildDomIssueReport,
  ALLOWED_SELECTOR_NAMES,
  ALLOWED_STAGES
};
