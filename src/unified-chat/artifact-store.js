// @ts-check
'use strict';

/**
 * Local artifact storage & strict-CSP sandboxed preview HTML builder for Unified Chat.
 *
 * - Saves every captured or downloaded artifact automatically under `<rootDir>/<chatId>/<filename>`.
 * - Default `<rootDir>` is `<userData>/artifacts` (configurable in Settings).
 * - Uses `sanitizeFilename` and `isSameOrInside` so untrusted AI titles/filenames can never escape
 *   the artifacts folder.
 * - Builds self-contained HTML documents with a strict Content-Security-Policy (`connect-src 'none'`,
 *   `frame-src 'none'`, `form-action 'none'`) for rendering inside a preload-free sandboxed
 *   `WebContentsView`.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { sanitizeFilename } = require('../handoff/artifacts');
const { isSameOrInside } = require('../agent/workspace-tools');
const { readJsonFileSafely } = require('../safe-json');
const { sanitizeDisplayUnicode } = require('./activity-format');

const PREVIEW_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "script-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data:",
  "connect-src 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'"
].join('; ');

/** @type {Record<string, { ext: string, mime: string, previewable: boolean }>} */
const TYPE_MAP = {
  'text/html': { ext: '.html', mime: 'text/html', previewable: true },
  html: { ext: '.html', mime: 'text/html', previewable: true },
  htm: { ext: '.html', mime: 'text/html', previewable: true },
  'image/svg+xml': { ext: '.svg', mime: 'image/svg+xml', previewable: true },
  svg: { ext: '.svg', mime: 'image/svg+xml', previewable: true },
  'application/vnd.ant.code': { ext: '.txt', mime: 'text/plain', previewable: true },
  'application/vnd.ant.react': { ext: '.jsx', mime: 'text/jsx', previewable: true },
  'application/vnd.ant.mermaid': { ext: '.mmd', mime: 'text/plain', previewable: true },
  mermaid: { ext: '.mmd', mime: 'text/plain', previewable: true },
  'text/markdown': { ext: '.md', mime: 'text/markdown', previewable: true },
  markdown: { ext: '.md', mime: 'text/markdown', previewable: true },
  md: { ext: '.md', mime: 'text/markdown', previewable: true },
  javascript: { ext: '.js', mime: 'text/javascript', previewable: true },
  js: { ext: '.js', mime: 'text/javascript', previewable: true },
  typescript: { ext: '.ts', mime: 'text/typescript', previewable: true },
  ts: { ext: '.ts', mime: 'text/typescript', previewable: true },
  jsx: { ext: '.jsx', mime: 'text/jsx', previewable: true },
  tsx: { ext: '.tsx', mime: 'text/tsx', previewable: true },
  css: { ext: '.css', mime: 'text/css', previewable: true },
  json: { ext: '.json', mime: 'application/json', previewable: true },
  python: { ext: '.py', mime: 'text/x-python', previewable: true },
  py: { ext: '.py', mime: 'text/x-python', previewable: true },
  sh: { ext: '.sh', mime: 'text/x-shellscript', previewable: true },
  bash: { ext: '.sh', mime: 'text/x-shellscript', previewable: true },
  sql: { ext: '.sql', mime: 'application/sql', previewable: true },
  'image/png': { ext: '.png', mime: 'image/png', previewable: true },
  'image/jpeg': { ext: '.jpg', mime: 'image/jpeg', previewable: true },
  'image/webp': { ext: '.webp', mime: 'image/webp', previewable: true },
  'image/gif': { ext: '.gif', mime: 'image/gif', previewable: true }
};

/**
 * @param {string} str
 * @returns {string}
 */
function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * @param {string} raw
 * @returns {Record<string, string>}
 */
function parseXmlAttributes(raw) {
  /** @type {Record<string, string>} */
  const attrs = {};
  const re = /([A-Za-z_:][A-Za-z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(String(raw || '')))) {
    attrs[m[1].toLowerCase()] = m[2] !== undefined ? m[2] : (m[3] || '');
  }
  return attrs;
}

/**
 * Sniff content when provider/DOM leaves `language` or `type` empty or generic (`txt`/`application/vnd.ant.code`).
 * @param {string} content
 * @returns {string}
 */
function sniffLanguageFromContent(content) {
  const sample = String(content || '').trimStart().slice(0, 1200);
  if (!sample) return '';
  if (/^<!doctype\s+html\b/i.test(sample) || /^<html\b/i.test(sample)) return 'html';
  if (/^<svg\b[\s\S]*>/i.test(sample)) return 'svg';
  if (
    /<(?:style|script|canvas|body|head)\b/i.test(sample) &&
    /<(?:div|main|section|canvas|svg|table|form|button|h1|h2)\b/i.test(sample)
  ) {
    return 'html';
  }
  if (
    /(?:^|\n)\s*import\s+React\b/.test(sample) ||
    (/(?:^|\n)\s*export\s+default\s+function\b/.test(sample) && /className=|onClick=|<div\b|<span\b/.test(sample))
  ) {
    return 'jsx';
  }
  if (/^(?:#{1,3}\s+\S|---\r?\n[\s\S]+?\r?\n---)/.test(sample) && /\n(?:#{1,4}\s+|[-*]\s+|\d+\.\s+)/.test(sample)) {
    return 'markdown';
  }
  return '';
}

/**
 * Resolve extension, MIME type, and clean filename for an artifact.
 * @param {{ title?: string, filename?: string, type?: string, language?: string, identifier?: string, content?: string }} meta
 * @returns {{ filename: string, mimeType: string, language: string, isRichVisual: boolean }}
 */
function resolveArtifactFileMeta(meta = {}) {
  let rawLang = String(meta.language || '').trim().toLowerCase();
  const rawType = String(meta.type || '').trim().toLowerCase();
  const isGenericLang = !rawLang || rawLang === 'txt' || rawLang === 'text' || rawLang === 'plain';
  const isGenericType = !rawType || rawType === 'text/plain' || rawType === 'application/vnd.ant.code';
  if (isGenericLang && isGenericType && meta.content) {
    const sniffed = sniffLanguageFromContent(meta.content);
    if (sniffed) rawLang = sniffed;
  }

  const typeEntry = TYPE_MAP[rawLang] || TYPE_MAP[rawType] || { ext: '.txt', mime: 'text/plain', previewable: true };

  let candidate = sanitizeDisplayUnicode(String(meta.filename || meta.title || meta.identifier || 'artifact')).trim();
  // Strip unsafe characters while keeping normal extensions
  candidate = sanitizeFilename(candidate.replace(/\s+/g, '-')) || 'artifact';
  if (!path.extname(candidate)) {
    candidate += typeEntry.ext;
  }
  const ext = path.extname(candidate).toLowerCase();
  let mimeType = typeEntry.mime;
  if (ext === '.html' || ext === '.htm') mimeType = 'text/html';
  else if (ext === '.svg') mimeType = 'image/svg+xml';
  else if (ext === '.md') mimeType = 'text/markdown';
  else if (ext === '.png') mimeType = 'image/png';
  else if (ext === '.jpg' || ext === '.jpeg') mimeType = 'image/jpeg';
  else if (ext === '.webp') mimeType = 'image/webp';
  else if (ext === '.gif') mimeType = 'image/gif';

  const language = rawLang || ext.replace(/^\./, '') || 'text';
  const isRichVisual =
    mimeType === 'text/html' ||
    mimeType === 'image/svg+xml' ||
    mimeType === 'text/markdown' ||
    mimeType.startsWith('image/');
  return { filename: candidate, mimeType, language, isRichVisual };
}

/**
 * Extract completed and currently-streaming artifacts from an assistant reply (both `<antArtifact>`
 * tags and substantial/named fenced code blocks like ```html or ```svg) so the right-hand preview
 * drawer can open optimistically while tokens are still arriving.
 *
 * @param {string} rawText
 * @returns {{
 *   completed: Array<{ identifier: string, title: string, filename: string, mimeType: string, language: string, content: string, isRichVisual: boolean }>,
 *   streaming: { identifier: string, title: string, filename: string, mimeType: string, language: string, partialContent: string, isRichVisual: boolean } | null,
 *   displayMarkdown: string
 * }}
 */
function extractArtifactsFromStream(rawText) {
  const src = String(rawText || '');
  if (!src) return { completed: [], streaming: null, displayMarkdown: '' };

  /** @type {Array<{ identifier: string, title: string, filename: string, mimeType: string, language: string, content: string, isRichVisual: boolean }>} */
  const completed = [];
  /** @type {{ identifier: string, title: string, filename: string, mimeType: string, language: string, partialContent: string, isRichVisual: boolean } | null} */
  let streaming = null;

  // 1. Complete <antArtifact ...>...</antArtifact> blocks
  const completeTagRe = /<antArtifact\b([^>]*)>([\s\S]*?)<\/antArtifact>/gi;
  let display = src.replace(completeTagRe, (_whole, attrStr, innerContent) => {
    const attrs = parseXmlAttributes(attrStr);
    const title = (attrs.title || attrs.identifier || 'Artifact').trim();
    const identifier = (attrs.identifier || title).trim();
    const resolved = resolveArtifactFileMeta({
      title,
      identifier,
      type: attrs.type || '',
      language: attrs.language || '',
      content: innerContent
    });
    completed.push({
      identifier,
      title,
      filename: resolved.filename,
      mimeType: resolved.mimeType,
      language: resolved.language,
      content: String(innerContent || '').replace(/^\n+|\n+$/g, ''),
      isRichVisual: resolved.isRichVisual
    });
    return `\n\n**[Artifact: ${title} (${resolved.filename})]**\n\n`;
  });

  // 2. Unclosed <antArtifact ...>... currently streaming
  const openTagMatch = /<antArtifact\b([^>]*)>([\s\S]*)$/i.exec(display);
  if (openTagMatch) {
    const attrs = parseXmlAttributes(openTagMatch[1]);
    const title = (attrs.title || attrs.identifier || 'Generating artifact…').trim();
    const identifier = (attrs.identifier || title).trim();
    const resolved = resolveArtifactFileMeta({
      title,
      identifier,
      type: attrs.type || '',
      language: attrs.language || '',
      content: openTagMatch[2] || ''
    });
    streaming = {
      identifier,
      title,
      filename: resolved.filename,
      mimeType: resolved.mimeType,
      language: resolved.language,
      partialContent: String(openTagMatch[2] || '').replace(/^\n+/, ''),
      isRichVisual: resolved.isRichVisual
    };
    display = `${display.slice(0, openTagMatch.index)}\n\n**[Generating artifact: ${title}…]**\n`;
  }

  // 3. Fenced HTML/SVG/Markdown/React/named-file/substantial code blocks
  const fenceRe = /```([A-Za-z0-9_+-]+)(?:[ \t]+([^\r\n`]+))?\r?\n([\s\S]*?)```/g;
  let fm;
  let fenceIdx = 0;
  while ((fm = fenceRe.exec(display))) {
    const lang = (fm[1] || '').trim().toLowerCase();
    if (lang === 'agent_tool') continue;
    const rawHeaderName = (fm[2] || '').trim();
    const body = String(fm[3] || '').replace(/\n+$/, '');
    const lineCount = body.split(/\r?\n/).length;
    const isVisualFence = lang === 'html' || lang === 'htm' || lang === 'svg' || lang === 'markdown' || lang === 'md';
    const isComponentFence = (lang === 'jsx' || lang === 'tsx') && body.trim().length >= 120;
    const isSubstantialCodeFence = lineCount >= 16 && body.trim().length >= 320 &&
      /^(?:javascript|js|typescript|ts|python|py|css|json|sql|rust|go|java|c|cpp|cs|ruby|php|yaml|yml|sh|bash|mermaid)$/.test(lang);
    const hasExplicitFilename = Boolean(rawHeaderName && /\.[A-Za-z0-9]{1,8}$/.test(rawHeaderName));
    if (!isVisualFence && !isComponentFence && !isSubstantialCodeFence && !hasExplicitFilename) continue;
    if (!hasExplicitFilename && body.trim().length < 60) continue;

    fenceIdx += 1;
    const extEntry = TYPE_MAP[lang];
    const ext = extEntry ? extEntry.ext : `.${lang}`;
    const defaultName = isVisualFence
      ? `preview-${fenceIdx}${ext}`
      : `artifact-${fenceIdx}${ext}`;
    const title = hasExplicitFilename
      ? rawHeaderName
      : (lang === 'svg'
        ? `SVG Graphic ${fenceIdx}`
        : (lang === 'html' || lang === 'htm'
          ? `HTML Preview ${fenceIdx}`
          : (lang === 'markdown' || lang === 'md'
            ? `Document ${fenceIdx}`
            : `${lang.toUpperCase()} Artifact ${fenceIdx}`)));
    const resolved = resolveArtifactFileMeta({
      title,
      filename: hasExplicitFilename ? rawHeaderName : defaultName,
      language: lang,
      content: body
    });
    completed.push({
      identifier: resolved.filename,
      title,
      filename: resolved.filename,
      mimeType: resolved.mimeType,
      language: resolved.language,
      content: body,
      isRichVisual: resolved.isRichVisual
    });
  }

  // 4. Unclosed streaming visual/component/substantial fenced code block at tail of message
  if (!streaming) {
    const withoutClosedFences = display.replace(fenceRe, '');
    const openFenceMatch = /```([A-Za-z0-9_+-]+)(?:[ \t]+([^\r\n`]+))?\r?\n([\s\S]*)$/.exec(withoutClosedFences);
    if (openFenceMatch) {
      const lang = (openFenceMatch[1] || '').trim().toLowerCase();
      const rawHeaderName = (openFenceMatch[2] || '').trim();
      const partial = String(openFenceMatch[3] || '');
      const lineCount = partial.split(/\r?\n/).length;
      const isVisualFence = lang === 'html' || lang === 'htm' || lang === 'svg' || lang === 'markdown' || lang === 'md';
      const isComponentOrLarge = lang === 'jsx' || lang === 'tsx' || (lineCount >= 14 && partial.length >= 280);
      const hasExplicitFilename = Boolean(rawHeaderName && /\.[A-Za-z0-9]{1,8}$/.test(rawHeaderName));
      if (lang !== 'agent_tool' && (isVisualFence || isComponentOrLarge || hasExplicitFilename)) {
        const extEntry = TYPE_MAP[lang];
        const ext = extEntry ? extEntry.ext : `.${lang || 'txt'}`;
        const title = hasExplicitFilename
          ? rawHeaderName
          : (lang === 'svg' ? 'SVG Graphic' : (lang === 'html' || lang === 'htm' ? 'HTML Preview' : `${lang.toUpperCase()} Artifact`));
        const resolved = resolveArtifactFileMeta({
          title,
          filename: hasExplicitFilename ? rawHeaderName : `preview${ext}`,
          language: lang,
          content: partial
        });
        streaming = {
          identifier: resolved.filename,
          title,
          filename: resolved.filename,
          mimeType: resolved.mimeType,
          language: resolved.language,
          partialContent: partial,
          isRichVisual: resolved.isRichVisual
        };
      }
    }
  }

  return {
    completed,
    streaming,
    displayMarkdown: display.trim()
  };
}

/**
 * Lightweight self-contained Markdown -> HTML converter for sandboxed Document Artifact previews.
 * @param {string} md
 * @returns {string}
 */
function renderMarkdownToPreviewHtml(md) {
  const fences = [];
  const src = sanitizeDisplayUnicode(String(md || '')).replace(/```([A-Za-z0-9_+-]*)\r?\n([\s\S]*?)```/g, (_m, lang, code) => {
    const idx = fences.length;
    const badge = lang ? `<div class="code-lang">${escapeHtml(lang)}</div>` : '';
    fences.push(`<div class="code-wrap">${badge}<pre><code>${escapeHtml(String(code || '').replace(/\n+$/, ''))}</code></pre></div>`);
    return `@@MDFENCE_${idx}@@`;
  });

  const inlineFmt = (s) => escapeHtml(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');

  const lines = src.split(/\r?\n/);
  const out = [];
  let inList = '';
  const closeList = () => {
    if (inList) {
      out.push(`</${inList}>`);
      inList = '';
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();
    if (!trimmed) {
      closeList();
      continue;
    }
    const fenceMatch = /^@@MDFENCE_(\d+)@@$/.exec(trimmed);
    if (fenceMatch) {
      closeList();
      out.push(fences[Number(fenceMatch[1])] || '');
      continue;
    }
    const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      closeList();
      const lvl = hMatch[1].length;
      out.push(`<h${lvl}>${inlineFmt(hMatch[2])}</h${lvl}>`);
      continue;
    }
    if (/^(?:---|\*\*\*|___)$/.test(trimmed)) {
      closeList();
      out.push('<hr>');
      continue;
    }
    const bqMatch = /^>\s?(.*)$/.exec(trimmed);
    if (bqMatch) {
      closeList();
      out.push(`<blockquote>${inlineFmt(bqMatch[1])}</blockquote>`);
      continue;
    }
    const ulMatch = /^[-*•]\s+(.+)$/.exec(trimmed);
    if (ulMatch) {
      if (inList !== 'ul') { closeList(); out.push('<ul>'); inList = 'ul'; }
      out.push(`<li>${inlineFmt(ulMatch[1])}</li>`);
      continue;
    }
    const olMatch = /^\d+[.)]\s+(.+)$/.exec(trimmed);
    if (olMatch) {
      if (inList !== 'ol') { closeList(); out.push('<ol>'); inList = 'ol'; }
      out.push(`<li>${inlineFmt(olMatch[1])}</li>`);
      continue;
    }
    closeList();
    out.push(`<p>${inlineFmt(trimmed)}</p>`);
  }
  closeList();
  return out.join('\n').replace(/@@MDFENCE_(\d+)@@/g, (_m, n) => fences[Number(n)] || '');
}

/**
 * Wrap an artifact's content in a self-contained, strict-CSP HTML document for rendering inside
 * Knitz's preload-free sandboxed preview `WebContentsView`.
 *
 * @param {{ title?: string, filename?: string, mimeType?: string, language?: string }} meta
 * @param {string | Buffer} content
 * @returns {string}
 */
function buildSandboxedPreviewHtml(meta, content) {
  const mime = String(meta && meta.mimeType || 'text/plain').toLowerCase();
  const title = escapeHtml(sanitizeDisplayUnicode(meta && (meta.title || meta.filename) || 'Artifact Preview'));
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`;
  const uiFont = "-apple-system,BlinkMacSystemFont,'SF Pro Text','SF Pro Display',system-ui,'Segoe UI','Noto Sans','Ubuntu','DejaVu Sans','Noto Color Emoji','Apple Color Emoji','Segoe UI Emoji',sans-serif";
  const monoFont = "'Cascadia Mono','JetBrains Mono',Consolas,ui-monospace,SFMono-Regular,Menlo,'DejaVu Sans Mono','Noto Color Emoji',monospace";

  if (mime.startsWith('image/') && mime !== 'image/svg+xml') {
    const b64 = Buffer.isBuffer(content)
      ? content.toString('base64')
      : Buffer.from(String(content || ''), 'utf8').toString('base64');
    const dataUrl = typeof content === 'string' && content.startsWith('data:image/')
      ? content
      : `data:${mime};base64,${b64}`;
    return [
      '<!DOCTYPE html><html><head><meta charset="UTF-8">',
      cspMeta,
      `<title>${title}</title>`,
      '<style>html,body{margin:0;height:100%;background:#0c0d10;display:flex;align-items:center;justify-content:center;overflow:auto;}img{max-width:96%;max-height:96%;object-fit:contain;border-radius:8px;}</style>',
      `</head><body><img src="${escapeHtml(dataUrl)}" alt="${title}"></body></html>`
    ].join('');
  }

  const rawText = Buffer.isBuffer(content) ? content.toString('utf8') : String(content || '');
  const text = sanitizeDisplayUnicode(rawText);

  if (mime === 'text/html') {
    // Strip any existing meta CSP tags so they cannot conflict, then inject UTF-8 charset + our strict CSP first in <head>
    const stripped = text.replace(/<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, '');
    if (/<head\b[^>]*>/i.test(stripped)) {
      return stripped.replace(/<head\b[^>]*>/i, (m) => `${m}\n<meta charset="UTF-8">\n${cspMeta}`);
    }
    if (/<html\b[^>]*>/i.test(stripped)) {
      return stripped.replace(/<html\b[^>]*>/i, (m) => `${m}<head><meta charset="UTF-8">${cspMeta}</head>`);
    }
    return `<!DOCTYPE html><html><head><meta charset="UTF-8">${cspMeta}<title>${title}</title></head><body>${stripped}</body></html>`;
  }

  if (mime === 'image/svg+xml') {
    const svgMatch = /<svg\b[\s\S]*<\/svg>/i.exec(text);
    const svgMarkup = svgMatch ? svgMatch[0] : '';
    return [
      '<!DOCTYPE html><html><head><meta charset="UTF-8">',
      cspMeta,
      `<title>${title}</title>`,
      `<style>html,body{margin:0;height:100%;background:#0f1115;color:#e4e4e7;font-family:${uiFont};display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;overflow:auto;}svg{max-width:100%;max-height:100%;height:auto;}</style>`,
      `</head><body>${svgMarkup || `<pre>${escapeHtml(text)}</pre>`}</body></html>`
    ].join('');
  }

  if (mime === 'text/markdown') {
    return [
      '<!DOCTYPE html><html><head><meta charset="UTF-8">',
      cspMeta,
      `<title>${title}</title>`,
      `<style>html,body{margin:0;background:#0f1115;color:#e4e4e7;font-family:${uiFont};font-size:14px;line-height:1.65;}main{max-width:740px;margin:0 auto;padding:24px 28px;}h1,h2,h3,h4{color:#f4f4f5;margin:1.2em 0 0.45em;line-height:1.3;}h1{font-size:1.55em;border-bottom:1px solid rgba(255,255,255,0.08);padding-bottom:0.3em;}h2{font-size:1.28em;}h3{font-size:1.1em;}p,ul,ol,blockquote{margin:0 0 0.9em;}ul,ol{padding-left:1.4em;}li{margin:0.25em 0;}code{font-family:${monoFont};font-size:0.9em;background:rgba(255,255,255,0.07);padding:2px 5px;border-radius:4px;}blockquote{border-left:3px solid #60a5fa;padding-left:12px;color:#a1a1aa;}.code-wrap{margin:0 0 1em;border:1px solid rgba(255,255,255,0.1);border-radius:8px;overflow:hidden;background:#090a0d;}.code-lang{padding:4px 10px;font-size:11px;color:#a1a1aa;background:rgba(255,255,255,0.04);border-bottom:1px solid rgba(255,255,255,0.06);font-family:${monoFont};}pre{margin:0;padding:12px 14px;overflow-x:auto;}pre code{background:none;padding:0;}hr{border:0;border-top:1px solid rgba(255,255,255,0.1);margin:1.4em 0;}</style>`,
      `</head><body><main>${renderMarkdownToPreviewHtml(text)}</main></body></html>`
    ].join('');
  }

  return [
    '<!DOCTYPE html><html><head><meta charset="UTF-8">',
    cspMeta,
    `<title>${title}</title>`,
    `<style>html,body{margin:0;background:#0c0d10;color:#e4e4e7;font-family:${monoFont};font-size:12.5px;line-height:1.58;}pre{margin:0;padding:16px 18px;white-space:pre-wrap;word-break:break-word;}</style>`,
    `</head><body><pre>${escapeHtml(text)}</pre></body></html>`
  ].join('');
}

class ArtifactStore {
  /**
   * @param {{
   *   defaultRootDir: string,
   *   getCustomRootDir?: () => string
   * }} opts
   */
  constructor({ defaultRootDir, getCustomRootDir }) {
    this.defaultRootDir = path.resolve(defaultRootDir);
    this.getCustomRootDir = typeof getCustomRootDir === 'function' ? getCustomRootDir : () => '';
  }

  /**
   * Resolve the active artifacts directory (custom folder from Settings if valid, otherwise `<userData>/artifacts`).
   * @returns {string}
   */
  getRootDir() {
    const custom = String(this.getCustomRootDir() || '').trim();
    if (custom && path.isAbsolute(custom)) {
      return path.resolve(custom);
    }
    return this.defaultRootDir;
  }

  /**
   * @returns {string}
   */
  _indexPath() {
    return path.join(this.getRootDir(), 'index.json');
  }

  /**
   * @returns {Record<string, any>}
   */
  _readIndex() {
    const idxFile = this._indexPath();
    if (!fs.existsSync(idxFile)) return {};
    try {
      const { data } = readJsonFileSafely(idxFile);
      return data && typeof data === 'object' ? data : {};
    } catch (_) {
      return {};
    }
  }

  /**
   * @param {Record<string, any>} index
   */
  _writeIndex(index) {
    const rootDir = this.getRootDir();
    fs.mkdirSync(rootDir, { recursive: true });
    const tmp = `${this._indexPath()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(index, null, 2), 'utf8');
    fs.renameSync(tmp, this._indexPath());
  }

  /**
   * Sanitize a conversation folder segment strictly inside `rootDir`.
   * @param {string} chatId
   * @returns {string}
   */
  _safeChatSegment(chatId) {
    const clean = String(chatId || 'general').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
    return clean || 'general';
  }

  /**
   * Persist an artifact file to disk under `<rootDir>/<chatId>/<filename>` and index its metadata.
   * @param {{
   *   chatId: string,
   *   identifier?: string,
   *   title?: string,
   *   filename?: string,
   *   type?: string,
   *   language?: string,
   *   mimeType?: string,
   *   content?: string,
   *   binaryBuffer?: Buffer | null,
   *   providerId?: string
   * }} input
   */
  saveArtifact(input) {
    const rootDir = this.getRootDir();
    const chatSeg = this._safeChatSegment(input.chatId);
    const chatDir = path.resolve(rootDir, chatSeg);
    if (!isSameOrInside(chatDir, rootDir)) {
      throw new Error('Refused unsafe artifact chat folder path.');
    }

    const resolved = resolveArtifactFileMeta({
      title: input.title,
      filename: input.filename,
      type: input.type || input.mimeType,
      language: input.language,
      identifier: input.identifier,
      content: input.content
    });
    const safeName = sanitizeFilename(resolved.filename) || 'artifact.txt';
    const targetPath = path.resolve(chatDir, safeName);
    if (!isSameOrInside(targetPath, chatDir)) {
      throw new Error('Refused unsafe artifact file path.');
    }

    fs.mkdirSync(chatDir, { recursive: true });
    const buf = Buffer.isBuffer(input.binaryBuffer)
      ? input.binaryBuffer
      : Buffer.from(String(input.content || ''), 'utf8');
    fs.writeFileSync(targetPath, buf);

    const index = this._readIndex();
    const stableKey = `${chatSeg}::${safeName}`;
    const existing = index[stableKey];
    const id = (existing && existing.id) || `art_${crypto.randomBytes(5).toString('hex')}`;
    const record = {
      id,
      key: stableKey,
      chatId: input.chatId,
      title: String(input.title || safeName).trim() || safeName,
      filename: safeName,
      filePath: targetPath,
      mimeType: input.mimeType || resolved.mimeType,
      language: resolved.language,
      isRichVisual: resolved.isRichVisual || String(input.mimeType || '').startsWith('image/'),
      byteLength: buf.length,
      providerId: String(input.providerId || ''),
      version: existing ? (Number(existing.version) || 1) + 1 : 1,
      updatedAt: Date.now()
    };
    index[stableKey] = record;
    this._writeIndex(index);
    return record;
  }

  /**
   * Look up a saved artifact by `id` and read its contents safely inside `rootDir`.
   * @param {string} artifactId
   * @returns {{ record: Record<string, any>, buffer: Buffer, text: string, previewHtml: string } | null}
   */
  loadArtifact(artifactId) {
    const id = String(artifactId || '').trim();
    if (!id) return null;
    const index = this._readIndex();
    const record = Object.values(index).find((item) => item && item.id === id);
    if (!record || typeof record.filePath !== 'string') return null;

    const rootDir = this.getRootDir();
    const resolvedPath = path.resolve(record.filePath);
    // Allow loading from either the current rootDir or the defaultRootDir (if user switched folders later)
    if (!isSameOrInside(resolvedPath, rootDir) && !isSameOrInside(resolvedPath, this.defaultRootDir)) {
      return null;
    }
    if (!fs.existsSync(resolvedPath)) return null;
    const buffer = fs.readFileSync(resolvedPath);
    const isBinaryImg = String(record.mimeType || '').startsWith('image/') && record.mimeType !== 'image/svg+xml';
    const text = isBinaryImg ? '' : buffer.toString('utf8');
    const previewHtml = buildSandboxedPreviewHtml(record, isBinaryImg ? buffer : text);
    return { record, buffer, text, previewHtml };
  }

  /**
   * List saved artifacts for a given chat, ordered newest-first.
   * @param {string} chatId
   * @returns {Array<Record<string, any>>}
   */
  listForChat(chatId) {
    const index = this._readIndex();
    return Object.values(index)
      .filter((item) => item && item.chatId === chatId)
      .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  }
}

module.exports = {
  PREVIEW_CSP,
  resolveArtifactFileMeta,
  extractArtifactsFromStream,
  buildSandboxedPreviewHtml,
  ArtifactStore
};
