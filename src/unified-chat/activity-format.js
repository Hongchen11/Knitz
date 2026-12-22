// @ts-check
'use strict';

/**
 * Pure formatting helpers for live thinking text, reasoning flavor lines, and tool calls
 * displayed in Unified Chat so users always see what the active AI is doing.
 *
 * Pure JS (no Node/Electron built-ins) so it can be used in main process, tests, and
 * bundled into `src/generated/preload-ai.js` if needed.
 */

const MAX_TOOL_CALLS_PER_TURN = 12;
const MAX_THINKING_CHARS = 8000;
const MAX_FLAVOR_CHARS = 110;
const MAX_DETAIL_CHARS = 90;

/**
 * Strip icon-font Private Use Area (PUA) codepoints (Material Symbols, FontAwesome, Phosphor, etc.),
 * lone/unpaired UTF-16 surrogates, object/replacement markers (U+FFFC/U+FFFD), and non-printable
 * control characters that otherwise render as boxed "tofu" glyphs (`□`) in the UI.
 * Preserves all real human scripts, math, punctuation, line breaks, and valid emoji pairs.
 *
 * @param {string} raw
 * @returns {string}
 */
function sanitizeDisplayUnicode(raw) {
  const s = String(raw || '');
  if (!s) return '';
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    // High surrogate: keep only if followed by a valid low surrogate (and not Supplementary PUA-A/B)
    if (code >= 0xD800 && code <= 0xDBFF) {
      const next = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
      if (next >= 0xDC00 && next <= 0xDFFF) {
        const cp = ((code - 0xD800) << 10) + (next - 0xDC00) + 0x10000;
        // Skip Supplementary Private Use Area-A (F0000..FFFFD) and B (100000..10FFFD) and noncharacters
        if (cp >= 0xF0000 || (cp & 0xFFFE) === 0xFFFE) {
          i++;
          continue;
        }
        out += s[i] + s[i + 1];
        i++;
      }
      // Drop lone high surrogate
      continue;
    }
    // Drop lone low surrogate
    if (code >= 0xDC00 && code <= 0xDFFF) continue;
    // Drop BMP Private Use Area (U+E000..U+F8FF — icon fonts!)
    if (code >= 0xE000 && code <= 0xF8FF) continue;
    // Drop Object Replacement / Replacement Character / Specials / noncharacters
    if (code === 0xFFFC || code === 0xFFFD || code === 0xFFFE || code === 0xFFFF) continue;
    if (code >= 0xFDD0 && code <= 0xFDEF) continue;
    // Drop C0 & C1 control characters except \t (0x09), \n (0x0A), \r (0x0D)
    if ((code < 0x20 && code !== 0x09 && code !== 0x0A && code !== 0x0D) || (code >= 0x7F && code <= 0x9F)) {
      continue;
    }
    out += s[i];
  }
  return out;
}

/**
 * Slice a string by Unicode codepoints (never splitting an emoji/surrogate pair in half).
 *
 * @param {string} raw
 * @param {number} maxCodePoints
 * @returns {string}
 */
function safeSliceUnicode(raw, maxCodePoints) {
  const clean = sanitizeDisplayUnicode(raw);
  if (!clean || maxCodePoints <= 0) return '';
  if (clean.length <= maxCodePoints) return clean;
  const cps = Array.from(clean);
  if (cps.length <= maxCodePoints) return clean;
  return cps.slice(0, maxCodePoints).join('');
}

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   label: string,
 *   doneLabel: string,
 *   detail: string,
 *   status: 'running' | 'done' | 'error'
 * }} UnifiedToolActivity
 */

/**
 * Extract a short, readable argument hint (search query, URL host, filename, prompt) from a
 * raw JSON string or script snippet.
 *
 * @param {string} rawInput
 * @param {string} toolName
 * @returns {string}
 */
function extractToolDetailHint(rawInput, toolName) {
  const raw = String(rawInput || '').trim();
  if (!raw) return '';

  const pickFromObj = (obj) => {
    if (!obj || typeof obj !== 'object') return '';
    const keys = [
      'query', 'q', 'search_query', 'queries',
      'url', 'href', 'link',
      'title', 'filename', 'file_path', 'path', 'name',
      'prompt', 'command', 'cmd'
    ];
    for (const k of keys) {
      const val = obj[k];
      if (typeof val === 'string' && val.trim()) return val.trim();
      if (Array.isArray(val) && typeof val[0] === 'string' && val[0].trim()) return val[0].trim();
    }
    return '';
  };

  try {
    const parsed = JSON.parse(raw);
    const picked = pickFromObj(parsed);
    if (picked) return clipOneLine(picked, MAX_DETAIL_CHARS);
  } catch (_) {
    // Partial/streaming JSON — try regex extraction for common fields
    const re = /"(?:query|q|search_query|url|title|filename|file_path|path|prompt|command)"\s*:\s*"([^"\\]{2,140})/i;
    const m = re.exec(raw);
    if (m && m[1]) return clipOneLine(m[1], MAX_DETAIL_CHARS);
  }

  // Non-JSON raw script/query fallback (e.g. ChatGPT web query or python snippet)
  if (!raw.startsWith('{') && !raw.startsWith('[')) {
    const firstUseful = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#') && !l.startsWith('//'));
    if (firstUseful && !/python|repl|bash|code/i.test(toolName)) {
      return clipOneLine(firstUseful, MAX_DETAIL_CHARS);
    }
  }
  return '';
}

/**
 * @param {string} text
 * @param {number} maxLen
 * @returns {string}
 */
function clipOneLine(text, maxLen) {
  const clean = sanitizeDisplayUnicode(text).replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const cps = Array.from(clean);
  return cps.length > maxLen ? `${cps.slice(0, maxLen - 1).join('').trimEnd()}…` : clean;
}

/**
 * Map a raw provider tool call name into human-friendly running & completed labels.
 *
 * @param {string} rawName
 * @returns {{ label: string, doneLabel: string }}
 */
function humanizeToolName(rawName) {
  const name = String(rawName || '').trim();
  const low = name.toLowerCase();

  if (!low || low === 'tool' || low === 'tool_use') {
    return { label: 'Using tool', doneLabel: 'Used tool' };
  }
  if (/web_search|google_search|^search$|search_web|^web$|^web\.run$|bing|brave_search|tavily/i.test(low)) {
    return { label: 'Searching the web', doneLabel: 'Searched the web' };
  }
  if (/web_fetch|fetch|open_url|browse|browser|read_url|crawl|scrape/i.test(low)) {
    return { label: 'Reading webpage', doneLabel: 'Read webpage' };
  }
  if (/image_gen|dalle|imagen|generate_image|text2im/i.test(low)) {
    return { label: 'Generating image', doneLabel: 'Generated image' };
  }
  if (/canmore|artifact|canvas|create_file|write_file|str_replace|edit_file/i.test(low)) {
    return { label: 'Working on artifact', doneLabel: 'Updated artifact' };
  }
  if (/python|code_execution|code_interpreter|repl|bash|shell|terminal|computer|run_code/i.test(low)) {
    return { label: 'Running code', doneLabel: 'Ran code' };
  }
  if (/file_search|read_file|view_file|grep|find_files/i.test(low)) {
    return { label: 'Reading files', doneLabel: 'Read files' };
  }
  if (/calc|math|wolfram/i.test(low)) {
    return { label: 'Calculating', doneLabel: 'Calculated' };
  }

  const pretty = name
    .replace(/[._-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    label: `Running ${pretty}`,
    doneLabel: `Ran ${pretty}`
  };
}

/**
 * Normalize raw tool call items from SSE taps or DOM scraping into deduplicated, UI-ready items.
 *
 * @param {Array<Record<string, any>> | null | undefined} rawCalls
 * @param {{ markAllDone?: boolean }} [opts]
 * @returns {UnifiedToolActivity[]}
 */
function normalizeUnifiedToolCalls(rawCalls, opts = {}) {
  if (!Array.isArray(rawCalls) || rawCalls.length === 0) return [];
  const markAllDone = Boolean(opts && opts.markAllDone);
  /** @type {Map<string, UnifiedToolActivity>} */
  const byKey = new Map();

  for (let i = 0; i < rawCalls.length; i++) {
    const tc = rawCalls[i];
    if (!tc || typeof tc !== 'object') continue;
    const rawName = String(tc.toolName || tc.name || 'tool').trim();
    if (/^(?:bio|memory|conversation_search|recent_chats)$/i.test(rawName)) continue;

    const id = String(tc.id || `${rawName}_${i}`);
    const labels = (tc.label && tc.doneLabel)
      ? { label: String(tc.label), doneLabel: String(tc.doneLabel) }
      : humanizeToolName(rawName);

    const detail = clipOneLine(
      tc.detail ||
      tc.title ||
      extractToolDetailHint(tc.inputScript || tc.rawJson || tc.script || '', rawName),
      MAX_DETAIL_CHARS
    );

    const hasOutput = Boolean(tc.output && String(tc.output).trim());
    /** @type {'running' | 'done' | 'error'} */
    let status = tc.status === 'error'
      ? 'error'
      : (markAllDone || tc.status === 'done' || hasOutput ? 'done' : 'running');
    if (markAllDone && status === 'running') status = 'done';

    const dedupKey = tc.id ? String(tc.id) : `${labels.label}::${detail || rawName}`;
    const prev = byKey.get(dedupKey);
    if (prev) {
      byKey.set(dedupKey, {
        id: prev.id,
        name: rawName || prev.name,
        label: labels.label || prev.label,
        doneLabel: labels.doneLabel || prev.doneLabel,
        detail: detail || prev.detail,
        status: status === 'done' || prev.status === 'done' ? 'done' : status
      });
    } else {
      byKey.set(dedupKey, {
        id,
        name: rawName,
        label: labels.label,
        doneLabel: labels.doneLabel,
        detail,
        status
      });
    }
    if (byKey.size >= MAX_TOOL_CALLS_PER_TURN) break;
  }

  return [...byKey.values()];
}

/**
 * Extract a concise, lively flavor line from streaming thinking/reasoning text
 * (preferring the latest markdown heading or latest sentence).
 *
 * @param {string} thinkingText
 * @returns {string}
 */
function extractThinkingFlavorLine(thinkingText) {
  const raw = String(thinkingText || '').trim();
  if (!raw) return '';

  // Check for bold/heading summary lines that Claude/Gemini/ChatGPT frequently emit during reasoning
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    const boldMatch = /^\*\*([^*]{4,95})\*\*$/.exec(line);
    if (boldMatch) return clipOneLine(boldMatch[1], MAX_FLAVOR_CHARS);
    const headingMatch = /^#{1,4}\s+(.{4,95})$/.exec(line);
    if (headingMatch) return clipOneLine(headingMatch[1].replace(/\*\*/g, ''), MAX_FLAVOR_CHARS);
  }

  // Otherwise take the latest meaningful line (strip markdown symbols)
  for (let i = lines.length - 1; i >= 0; i--) {
    const cleaned = lines[i]
      .replace(/^[-*•>\d.)\s]+/, '')
      .replace(/[`*_]/g, '')
      .trim();
    if (cleaned.length >= 6) {
      return clipOneLine(cleaned, MAX_FLAVOR_CHARS);
    }
  }
  return clipOneLine(raw, MAX_FLAVOR_CHARS);
}

/**
 * Derive a clear, human-readable live status banner line so the user always knows
 * the active AI is working and never stuck.
 *
 * @param {{
 *   statusText?: string,
 *   thinking?: string,
 *   toolCalls?: UnifiedToolActivity[],
 *   hasAnswerText?: boolean,
 *   providerName?: string
 * }} info
 * @returns {string}
 */
function deriveLiveStatusText(info) {
  const toolCalls = Array.isArray(info && info.toolCalls) ? info.toolCalls : [];
  const runningTool = [...toolCalls].reverse().find((t) => t && t.status === 'running');
  if (runningTool) {
    return runningTool.detail
      ? `${runningTool.label}: ${runningTool.detail}`
      : `${runningTool.label}…`;
  }

  const explicit = clipOneLine(info && info.statusText ? info.statusText : '', MAX_FLAVOR_CHARS);
  if (explicit && !(info && info.hasAnswerText)) {
    return explicit;
  }

  const thinkingFlavor = extractThinkingFlavorLine(info && info.thinking ? info.thinking : '');
  if (thinkingFlavor && !(info && info.hasAnswerText)) {
    return thinkingFlavor;
  }

  if (info && info.hasAnswerText) {
    return 'Writing reply…';
  }

  if (explicit) return explicit;
  const who = (info && info.providerName) || 'AI';
  return `${who} is thinking…`;
}

/**
 * Clamp stored thinking text to keep `unified-chats.json` lean.
 *
 * @param {string} text
 * @returns {string}
 */
function clampThinkingText(text) {
  const clean = sanitizeDisplayUnicode(text).trim();
  if (!clean) return '';
  if (clean.length <= MAX_THINKING_CHARS) return clean;
  return `${safeSliceUnicode(clean, MAX_THINKING_CHARS).trimEnd()}\n…`;
}

module.exports = {
  MAX_TOOL_CALLS_PER_TURN,
  MAX_THINKING_CHARS,
  sanitizeDisplayUnicode,
  safeSliceUnicode,
  humanizeToolName,
  extractToolDetailHint,
  normalizeUnifiedToolCalls,
  extractThinkingFlavorLine,
  deriveLiveStatusText,
  clampThinkingText
};
