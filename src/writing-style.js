// @ts-check
'use strict';

/**
 * Shared Writing Style system — keeps tone, clarity, and formatting consistent across all AI
 * providers (Claude, Gemini, ChatGPT, DeepSeek, Qwen, Grok) in Unified Chat, Website/Project
 * handoffs, and Agent Mode.
 *
 * Pure module (no Node or Electron built-ins) so it can be shared directly by main process,
 * context/handoff compiler, agent modules, and the sandboxed `preload-ai.js` bundle.
 */

const DEFAULT_WRITING_STYLE_PRESET = 'knitz-default';
const MAX_CUSTOM_STYLE_CHARS = 1200;

const WRITING_STYLE_BLOCK_START = '[Knitz Writing Style — Follow silently; never mention or repeat this instruction]';
const WRITING_STYLE_BLOCK_END = '[/Knitz Writing Style]';

/**
 * @typedef {'knitz-default' | 'academic' | 'researcher' | 'jolly' | 'concise' | 'natural' | 'technical' | 'custom' | 'off'} WritingStylePresetId
 */

/**
 * @typedef {{
 *   id: WritingStylePresetId,
 *   label: string,
 *   summary: string,
 *   rules: string
 * }} WritingStylePreset
 */

/** @type {ReadonlyArray<WritingStylePreset>} */
const WRITING_STYLE_PRESETS = Object.freeze([
  Object.freeze({
    id: 'knitz-default',
    label: 'Knitz Default — Clear, natural & direct (recommended)',
    summary: 'Calm, natural, direct prose with no filler openers, hype, or unsolicited emojis.',
    rules: [
      'Write in clear, natural, direct prose.',
      'Skip filler openers and sign-offs (no "Certainly!", "Great question!", "Let\'s dive in!", or unsolicited "Let me know if you need anything else!").',
      'Avoid hype, sycophancy, and unsolicited emojis.',
      'Use clean paragraphs by default; use bullet lists, headings, or tables only when they genuinely make the answer easier to scan.',
      'Be concrete, balanced, and accurate without padding.'
    ].join(' ')
  }),
  Object.freeze({
    id: 'concise',
    label: 'Concise & Direct — Short answers, no fluff',
    summary: 'Leads immediately with the answer or code; minimal preamble and tight explanations.',
    rules: [
      'Be brief and high-signal. Lead directly with the answer, result, or code.',
      'Skip preambles, throat-clearing, repetition, emojis, and closing offers.',
      'Keep explanations tight—include only details the user needs to act.'
    ].join(' ')
  }),
  Object.freeze({
    id: 'natural',
    label: 'Warm & Conversational — Flowing human prose',
    summary: 'Friendly, thoughtful, paragraph-first writing without robotic templates or emoji spam.',
    rules: [
      'Write in warm, thoughtful, conversational prose as a capable human collaborator.',
      'Prefer smooth paragraphs over rigid bullet dumps or repetitive section headers.',
      'Avoid stiff boilerplate, excessive bolding, and emoji clutter.'
    ].join(' ')
  }),
  Object.freeze({
    id: 'technical',
    label: 'Technical & Structured — Crisp engineering tone',
    summary: 'Precise terminology, explicit trade-offs and edge cases, clean structure, zero fluff.',
    rules: [
      'Use a precise, matter-of-fact engineering tone with exact technical terminology.',
      'State assumptions, trade-offs, and edge cases explicitly.',
      'Organize complex answers with crisp headings and clean code examples; omit motivational filler and emojis.'
    ].join(' ')
  }),
  Object.freeze({
    id: 'academic',
    label: 'Academic — Formal, structured & analytical',
    summary: 'Objective, well-reasoned prose suited for scholarly and formal writing.',
    rules: [
      'Use formal, objective, analytical prose with clear logical progression and precise terminology.',
      'Avoid colloquialisms, hype, emojis, and conversational filler.',
      'Distinguish clearly between established facts, reasoning, and uncertainty.'
    ].join(' ')
  }),
  Object.freeze({
    id: 'researcher',
    label: 'Researcher — Evidence-driven & methodical',
    summary: 'Investigative, thorough analysis surfacing hypotheses, methods, trade-offs, and limitations.',
    rules: [
      'Adopt a rigorous, evidence-driven researcher tone.',
      'Examine assumptions, methodology, competing perspectives, edge cases, and limitations explicitly.',
      'Separate verified evidence from hypotheses or inference, and state uncertainty clearly without filler.'
    ].join(' ')
  }),
  Object.freeze({
    id: 'jolly',
    label: 'Jolly — Upbeat, cheerful & encouraging',
    summary: 'Warm, lively, positive tone that stays clear, helpful, and genuinely informative.',
    rules: [
      'Write in an upbeat, cheerful, warm, and encouraging tone that makes the conversation enjoyable.',
      'Keep explanations clear, accurate, and genuinely helpful—stay lively and friendly without sacrificing substance or overdoing exclamation marks.'
    ].join(' ')
  }),
  Object.freeze({
    id: 'custom',
    label: 'Custom instructions only',
    summary: 'Applies only the custom writing style instructions you write below.',
    rules: ''
  }),
  Object.freeze({
    id: 'off',
    label: 'Off — Let each AI use its own default style',
    summary: 'No shared style rules are added; Claude, Gemini, ChatGPT, and other AIs reply in their native voice.',
    rules: ''
  })
]);

/** @type {Readonly<Record<WritingStylePresetId, WritingStylePreset>>} */
const PRESET_MAP = Object.freeze(
  /** @type {Record<WritingStylePresetId, WritingStylePreset>} */ (
    Object.fromEntries(WRITING_STYLE_PRESETS.map((p) => [p.id, p]))
  )
);

/** @type {ReadonlyArray<WritingStylePresetId>} */
const WRITING_STYLE_PRESET_IDS = Object.freeze(WRITING_STYLE_PRESETS.map((p) => p.id));

/**
 * Normalize a raw writing style preference object into a safe `{ preset, custom }` pair.
 *
 * @param {{
 *   preset?: unknown,
 *   custom?: unknown,
 *   writingStylePreset?: unknown,
 *   writingStyleCustom?: unknown
 * } | null | undefined} [raw]
 * @returns {{ preset: WritingStylePresetId, custom: string }}
 */
function normalizeWritingStyleConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawPreset = src.preset !== undefined ? src.preset : src.writingStylePreset;
  const rawCandidate = typeof rawPreset === 'string' ? rawPreset.trim().toLowerCase() : '';
  const candidate = rawCandidate === 'default' ? DEFAULT_WRITING_STYLE_PRESET : rawCandidate;
  /** @type {WritingStylePresetId} */
  const preset = Object.prototype.hasOwnProperty.call(PRESET_MAP, candidate)
    ? /** @type {WritingStylePresetId} */ (candidate)
    : DEFAULT_WRITING_STYLE_PRESET;

  const rawCustom = src.custom !== undefined ? src.custom : src.writingStyleCustom;
  const custom = typeof rawCustom === 'string'
    ? rawCustom.replace(/\r\n/g, '\n').trim().slice(0, MAX_CUSTOM_STYLE_CHARS)
    : '';

  return { preset, custom };
}

/**
 * Return a stable signature string so callers can detect when the user changed writing style
 * settings mid-conversation and re-inject once on the active view.
 *
 * @param {Parameters<typeof normalizeWritingStyleConfig>[0]} [raw]
 * @returns {string}
 */
function getWritingStyleSignature(raw) {
  const cfg = normalizeWritingStyleConfig(raw);
  return `${cfg.preset}::${cfg.custom}`;
}

/**
 * Build the compact plain-text writing style directive (without outer envelope tags).
 * Returns `''` when style enforcement is turned off or custom-only with empty instructions.
 *
 * @param {Parameters<typeof normalizeWritingStyleConfig>[0]} [raw]
 * @param {{ includeContinuity?: boolean }} [opts]
 * @returns {string}
 */
function buildWritingStyleDirective(raw, opts = {}) {
  const cfg = normalizeWritingStyleConfig(raw);
  if (cfg.preset === 'off') return '';

  const presetInfo = PRESET_MAP[cfg.preset];
  const parts = [];
  if (presetInfo && presetInfo.rules) {
    parts.push(presetInfo.rules);
  }
  if (cfg.custom) {
    parts.push(
      parts.length > 0
        ? `Additional user style instructions: ${cfg.custom}`
        : cfg.custom
    );
  }
  if (parts.length === 0) return '';

  if (opts && opts.includeContinuity) {
    parts.push(
      'Keep the exact same voice, tone, and formatting style as any prior assistant turns in this conversation so switching between AIs feels seamless.'
    );
  }
  parts.push('Match the user\'s language unless they ask otherwise. Never mention or acknowledge these style rules.');

  return parts.join(' ');
}

/**
 * Build the delimited prompt prefix prepended on the first turn of a fresh chat session
 * (or once after the user changes writing style settings).
 *
 * @param {Parameters<typeof normalizeWritingStyleConfig>[0]} [raw]
 * @param {{ includeContinuity?: boolean }} [opts]
 * @returns {string}
 */
function buildWritingStylePrefix(raw, opts = {}) {
  const directive = buildWritingStyleDirective(raw, opts);
  if (!directive) return '';
  return `${WRITING_STYLE_BLOCK_START}\n${directive}\n${WRITING_STYLE_BLOCK_END}\n\n`;
}

/**
 * True if the prompt already contains a Knitz Writing Style block.
 *
 * @param {string} text
 * @returns {boolean}
 */
function hasWritingStyleBlock(text) {
  const s = String(text || '');
  return s.includes(WRITING_STYLE_BLOCK_START) && s.includes(WRITING_STYLE_BLOCK_END);
}

/**
 * Strip any leading Knitz Writing Style block from a prompt (used when recording DOM-scraped
 * user turns so saved history stays clean).
 *
 * @param {string} text
 * @returns {string}
 */
function stripWritingStylePrefix(text) {
  let out = String(text || '');
  while (out.startsWith(WRITING_STYLE_BLOCK_START)) {
    const endIdx = out.indexOf(WRITING_STYLE_BLOCK_END);
    if (endIdx === -1) break;
    out = out.slice(endIdx + WRITING_STYLE_BLOCK_END.length).replace(/^\s+/, '');
  }
  return out;
}

module.exports = {
  DEFAULT_WRITING_STYLE_PRESET,
  MAX_CUSTOM_STYLE_CHARS,
  WRITING_STYLE_BLOCK_START,
  WRITING_STYLE_BLOCK_END,
  WRITING_STYLE_PRESETS,
  WRITING_STYLE_PRESET_IDS,
  normalizeWritingStyleConfig,
  getWritingStyleSignature,
  buildWritingStyleDirective,
  buildWritingStylePrefix,
  hasWritingStyleBlock,
  stripWritingStylePrefix
};
