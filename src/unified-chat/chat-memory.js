// @ts-check
'use strict';

/**
 * Independent Per-History Memory & Fresh-Chat Isolation for Unified Chat.
 *
 * Design guarantees:
 * 1. Fresh New Chats: Every new chat starts completely clean (`FRESH_CHAT_NO_MEMORY_DIRECTIVE`),
 *    instructing the AI NOT to use any provider-saved account memory, profile/bio facts, or
 *    outside conversation history.
 * 2. Independent Per-History Memory: Each conversation in History maintains its own isolated,
 *    compacted `memory` summary (`summary`, `autoSummary`, `isCustom`, `turnCount`, `updatedAt`).
 *    Memories are NEVER shared across separate chats — a chat's memory is only used to give
 *    another AI session/account seamless context when continuing THAT specific conversation.
 */

const { sanitizeDisplayUnicode, safeSliceUnicode } = require('./activity-format');

const MAX_MEMORY_SUMMARY_CHARS = 1800;
const MAX_CUSTOM_MEMORY_CHARS = 3000;

const FRESH_CHAT_NO_MEMORY_DIRECTIVE =
  '[Knitz Fresh Chat — Start completely fresh. Do NOT access, search, or reference any saved account memories, user profile/bio facts, or past conversations outside this thread. Rely strictly on what is shared in this chat.]';

/**
 * @typedef {{
 *   summary: string,
 *   autoSummary: string,
 *   isCustom: boolean,
 *   turnCount: number,
 *   updatedAt: number | null
 * }} ChatMemoryRecord
 */

/**
 * @returns {ChatMemoryRecord}
 */
function createEmptyChatMemory() {
  return {
    summary: '',
    autoSummary: '',
    isCustom: false,
    turnCount: 0,
    updatedAt: null
  };
}

/**
 * Normalize a persisted or partial memory object on a chat record.
 *
 * @param {any} raw
 * @returns {ChatMemoryRecord}
 */
function normalizeChatMemory(raw) {
  if (!raw || typeof raw !== 'object') return createEmptyChatMemory();
  const autoSummary = safeSliceUnicode(String(raw.autoSummary || ''), MAX_MEMORY_SUMMARY_CHARS).trim();
  const isCustom = Boolean(raw.isCustom && typeof raw.summary === 'string' && raw.summary.trim());
  const summary = isCustom
    ? safeSliceUnicode(String(raw.summary || ''), MAX_CUSTOM_MEMORY_CHARS).trim()
    : (safeSliceUnicode(String(raw.summary || autoSummary || ''), MAX_MEMORY_SUMMARY_CHARS).trim());
  return {
    summary,
    autoSummary: autoSummary || (!isCustom ? summary : ''),
    isCustom,
    turnCount: Math.max(0, Number(raw.turnCount) || 0),
    updatedAt: Number(raw.updatedAt) || null
  };
}

/**
 * Strip code blocks, artifact placeholders, and markdown decoration down to clean single-line prose.
 *
 * @param {string} text
 * @param {number} maxChars
 * @returns {string}
 */
function condenseTurnLine(text, maxChars = 140) {
  let clean = sanitizeDisplayUnicode(String(text || ''))
    .replace(/<antArtifact\b[^>]*>[\s\S]*?<\/antArtifact>/gi, ' [artifact] ')
    .replace(/```[\s\S]*?```/g, ' [code] ')
    .replace(/\*\*\[(?:Artifact|Generating artifact):[^\]]+\]\*\*/gi, '')
    .replace(/^(?:sure|certainly|of course|great question|here(?:'s| is) (?:a|the|an)\b[^:.\n]*[:.]?)\s*/i, '')
    .replace(/[#>*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  if (Array.from(clean).length <= maxChars) return clean;
  return `${safeSliceUnicode(clean, maxChars - 1).trimEnd()}…`;
}

/**
 * Extract concrete decisions, preferences, or constraints stated by the user within THIS chat only.
 *
 * @param {Array<Record<string, any>>} messages
 * @returns {string[]}
 */
function extractChatScopedDecisions(messages) {
  /** @type {string[]} */
  const found = [];
  const seen = new Set();
  const cueRe = /\b(?:always|never|must|do not|don't|prefer|make sure|keep it|use\s+[A-Za-z0-9+#.-]+|avoid\s+|format\s+as|target\s+|write\s+in)\b/i;

  for (const msg of messages) {
    if (!msg || msg.role !== 'user' || !msg.text) continue;
    const sentences = sanitizeDisplayUnicode(String(msg.text))
      .split(/(?:[\r\n]+|(?<=[.!?])\s+)/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 10 && s.length <= 150);
    for (const sent of sentences) {
      if (!cueRe.test(sent)) continue;
      const key = sent.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      found.push(condenseTurnLine(sent, 115));
      if (found.length >= 5) return found;
    }
  }
  return found;
}

/**
 * Deterministically compact a conversation's full message & artifact history into a concise,
 * self-contained memory summary for that specific conversation.
 *
 * @param {{ title?: string, messages?: Array<Record<string, any>> }} chat
 * @param {Array<{ title?: string, filename?: string, language?: string }>} [artifactsList]
 * @returns {string}
 */
function compileCompactedChatMemory(chat, artifactsList = []) {
  const messages = Array.isArray(chat && chat.messages) ? chat.messages : [];
  const userMsgs = messages.filter((m) => m && m.role === 'user' && String(m.text || '').trim());
  const assistantMsgs = messages.filter((m) => m && m.role === 'assistant' && String(m.displayMarkdown || m.text || '').trim());

  if (userMsgs.length === 0 && assistantMsgs.length === 0) {
    return '';
  }

  const lines = [];

  // 1. Core topic / goal of this conversation
  const firstPrompt = condenseTurnLine(userMsgs[0] ? userMsgs[0].text : (chat.title || ''), 170);
  if (firstPrompt) {
    lines.push(`Topic: ${firstPrompt}`);
  }

  // 2. User preferences / constraints stated inside this chat
  const decisions = extractChatScopedDecisions(messages);
  if (decisions.length > 0) {
    lines.push(`Key choices: ${decisions.join('; ')}`);
  }

  // 3. Compacted exchange arc (pairs of User -> Assistant condensed to high-signal milestones)
  /** @type {Array<{ q: string, a: string }>} */
  const pairs = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (!m || m.role !== 'user') continue;
    const q = condenseTurnLine(m.text || '', 95);
    let a = '';
    for (let j = i + 1; j < messages.length; j++) {
      if (messages[j] && messages[j].role === 'user') break;
      if (messages[j] && messages[j].role === 'assistant') {
        a = condenseTurnLine(messages[j].displayMarkdown || messages[j].text || '', 115);
        if (a) break;
      }
    }
    if (q || a) pairs.push({ q, a });
  }

  if (pairs.length > 1) {
    // Sample evenly if history is very long, always keeping earliest & recent exchanges
    const middlePairs = pairs.slice(0, -1);
    const sampled = middlePairs.length <= 5
      ? middlePairs
      : [
          middlePairs[0],
          middlePairs[Math.floor(middlePairs.length / 3)],
          middlePairs[Math.floor((middlePairs.length * 2) / 3)],
          middlePairs[middlePairs.length - 1]
        ];
    const progressItems = sampled.map((p) => (p.a ? `- ${p.q} -> ${p.a}` : `- ${p.q}`));
    lines.push(`History highlights:\n${progressItems.join('\n')}`);
  }

  // 4. Artifacts produced in this conversation
  if (Array.isArray(artifactsList) && artifactsList.length > 0) {
    const artNames = artifactsList
      .slice(0, 5)
      .map((a) => sanitizeDisplayUnicode(String(a.title || a.filename || '')).trim())
      .filter(Boolean);
    if (artNames.length > 0) {
      lines.push(`Created in this chat: ${artNames.join(', ')}`);
    }
  }

  // 5. Latest exchange state
  const latestPair = pairs[pairs.length - 1];
  if (latestPair) {
    const latestStr = latestPair.a
      ? `${latestPair.q} -> ${latestPair.a}`
      : `${latestPair.q} (awaiting reply)`;
    if (pairs.length > 1 || latestPair.a) {
      lines.push(`Latest state: ${latestStr}`);
    }
  }

  return safeSliceUnicode(lines.join('\n'), MAX_MEMORY_SUMMARY_CHARS).trim();
}

/**
 * Recompute `autoSummary` from a chat's history and update `chat.memory` (preserving user edits
 * when `isCustom` is true).
 *
 * @param {Record<string, any>} chat
 * @param {Array<{ title?: string, filename?: string, language?: string }>} [artifactsList]
 * @returns {ChatMemoryRecord}
 */
function refreshChatMemory(chat, artifactsList = []) {
  const prev = normalizeChatMemory(chat && chat.memory);
  const messages = Array.isArray(chat && chat.messages) ? chat.messages : [];
  const autoSummary = compileCompactedChatMemory(chat, artifactsList);
  const now = Date.now();
  /** @type {ChatMemoryRecord} */
  const next = {
    summary: prev.isCustom && prev.summary ? prev.summary : autoSummary,
    autoSummary,
    isCustom: Boolean(prev.isCustom && prev.summary),
    turnCount: messages.length,
    updatedAt: messages.length > 0 || prev.isCustom ? now : prev.updatedAt
  };
  if (chat && typeof chat === 'object') {
    chat.memory = next;
  }
  return next;
}

module.exports = {
  MAX_MEMORY_SUMMARY_CHARS,
  MAX_CUSTOM_MEMORY_CHARS,
  FRESH_CHAT_NO_MEMORY_DIRECTIVE,
  createEmptyChatMemory,
  normalizeChatMemory,
  compileCompactedChatMemory,
  refreshChatMemory
};
