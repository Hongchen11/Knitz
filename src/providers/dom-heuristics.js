// @ts-check
'use strict';

/**
 * Pure, dependency-free DOM resilience helpers bundled into the sandboxed AI-view preload.
 *
 * Provides:
 *   1. Open Shadow DOM deep querying (`querySelectorDeep`, `querySelectorAllDeep`, `walkElementsDeep`)
 *   2. Behavioral + geometric scoring for composers, send buttons, and stop buttons when CSS selectors break
 *   3. Selector-free MutationObserver reply filtering so streaming assistant replies are found even when
 *      every class name and data-testid on the page changes.
 *
 * Pure data/DOM helpers only: must stay free of Node imports (verified by test/security.test.js).
 */

const MAX_SHADOW_DEPTH = 10;

const SEARCH_HINT_RE = /\b(?:search|filter|find|lookup|query\s+history)\b|搜索|查找/i;
const COMPOSER_POSITIVE_RE = /\b(?:message|prompt|ask|reply|chat|type\s+here|write\s+a|how\s+can\s+i\s+help|talk\s+to|anything|enter\s+a\s+prompt)\b|发送消息|输入|提问/i;

const SEND_POSITIVE_RE = /\b(?:send|submit|ask|enter|arrow[-_\s]?up|paper[-_\s]?plane)\b|发送|提交/i;
const NON_SEND_BUTTON_RE = /\b(?:attach|upload|file|image|photo|camera|voice|mic|microphone|audio|speak|dictate|record|search|web|browse|browse\s+web|close|cancel|dismiss|stop|pause|abort|halt|copy|copied|edit|rename|delete|remove|trash|setting|gear|cog|sidebar|menu|drawer|collapse|expand|toggle|model|switch|think|thinking|reason|reasoning|deepthink|deep\s*research|tools?|plus|add|new\s+chat|share|export|download|feedback|thumb|like|dislike|helpful|report|help|info|profile|account|avatar|sign|login|logout|upgrade|plan|pricing|emoji|sticker|prompt\s+library|temporary|incognito)\b|上传|附件|语音|麦克风|搜索|关闭|取消|停止|复制|编辑|删除|设置|侧边栏|菜单|模型|思考|新建|分享|下载/i;

const STOP_POSITIVE_RE = /\b(?:stop|cancel\s+generat|abort|halt|interrupt|pause\s+generat)\b|停止|终止/i;
const IGNORE_REPLY_UI_RE = /^(?:copy|copied|copy\s+code|edit|retry|regenerate|share|good\s+response|bad\s+response|helpful|not\s+helpful|report|stop|send|reply|more|close|open|download|code|preview|show\s+thinking|hide\s+thinking|view|sources?|\d+\s*sources?|new\s+chat|upgrade|log\s*in|sign\s*in|sign\s*up|continue|dismiss|got\s+it|ok|cancel)$/i;

/**
 * Safely walk a DOM tree including open `shadowRoot` subtrees.
 * @param {any} root
 * @param {(el: any) => (boolean | void)} visitor Return `true` to stop traversal early.
 * @param {number} [maxDepth]
 */
function walkElementsDeep(root, visitor, maxDepth = MAX_SHADOW_DEPTH) {
  if (!root || typeof visitor !== 'function') return;
  const visited = new Set();

  /** @param {any} node @param {number} depth */
  const visitTree = (node, depth) => {
    if (!node || depth > maxDepth || visited.has(node)) return false;
    visited.add(node);

    const children = node.children || node.childNodes;
    if (!children || typeof children.length !== 'number') return false;

    for (let i = 0; i < children.length; i++) {
      const el = children[i];
      if (!el || el.nodeType !== 1) continue;
      if (visitor(el) === true) return true;
      if (el.shadowRoot) {
        if (visitTree(el.shadowRoot, depth + 1)) return true;
      }
      if (visitTree(el, depth)) return true;
    }
    return false;
  };

  if (root.nodeType === 9) {
    // Document node
    if (root.documentElement) {
      if (visitor(root.documentElement) === true) return;
      if (root.documentElement.shadowRoot && visitTree(root.documentElement.shadowRoot, 1)) return;
      visitTree(root.documentElement, 0);
    }
    return;
  }

  if (root.nodeType === 1) {
    if (visitor(root) === true) return;
    if (root.shadowRoot && visitTree(root.shadowRoot, 1)) return;
  }
  visitTree(root, 0);
}

/**
 * Like `root.querySelector(selector)`, but traverses into open Shadow DOM trees if needed.
 * Fast path checks `root.querySelector(selector)` directly before walking shadow roots.
 * @param {any} root
 * @param {string} selector
 * @returns {any | null}
 */
function querySelectorDeep(root, selector) {
  if (!root || !selector || typeof selector !== 'string') return null;
  try {
    if (typeof root.querySelector === 'function') {
      const direct = root.querySelector(selector);
      if (direct) return direct;
    }
  } catch (_) {
    return null;
  }

  let found = null;
  walkElementsDeep(root, (el) => {
    if (!el.shadowRoot || typeof el.shadowRoot.querySelector !== 'function') return false;
    try {
      const hit = el.shadowRoot.querySelector(selector);
      if (hit) {
        found = hit;
        return true;
      }
    } catch (_) {}
    return false;
  });
  return found;
}

/**
 * Like `root.querySelectorAll(selector)`, collecting matches across light DOM and open Shadow DOM.
 * Preserves document order and deduplicates elements.
 * @param {any} root
 * @param {string} selector
 * @returns {any[]}
 */
function querySelectorAllDeep(root, selector) {
  if (!root || !selector || typeof selector !== 'string') return [];
  const results = [];
  const seen = new Set();

  const collectFrom = (container) => {
    if (!container || typeof container.querySelectorAll !== 'function') return;
    try {
      const list = container.querySelectorAll(selector);
      for (let i = 0; i < list.length; i++) {
        const node = list[i];
        if (node && !seen.has(node)) {
          seen.add(node);
          results.push(node);
        }
      }
    } catch (_) {}
  };

  collectFrom(root);

  walkElementsDeep(root, (el) => {
    if (el.shadowRoot) {
      collectFrom(el.shadowRoot);
    }
  });

  return results;
}

/**
 * Score an editable candidate element for how likely it is to be the main AI chat composer.
 * Pure function so it can be thoroughly unit-tested without a real browser.
 *
 * @param {{
 *   tagName?: string,
 *   role?: string,
 *   contentEditable?: boolean,
 *   disabled?: boolean,
 *   readOnly?: boolean,
 *   type?: string,
 *   ariaLabel?: string,
 *   placeholder?: string,
 *   name?: string,
 *   id?: string,
 *   inNavOrAside?: boolean,
 *   inHeader?: boolean,
 *   inDialog?: boolean,
 *   rect?: { left: number, top: number, right: number, bottom: number, width: number, height: number }
 * }} candidate
 * @param {{ width: number, height: number }} [viewport]
 * @returns {number}
 */
function scoreComposerCandidate(candidate, viewport = { width: 1280, height: 800 }) {
  if (!candidate || candidate.disabled || candidate.readOnly) return -1000;
  const tag = String(candidate.tagName || '').toUpperCase();
  const role = String(candidate.role || '').toLowerCase();
  const type = String(candidate.type || '').toLowerCase();
  const isEditable =
    tag === 'TEXTAREA' ||
    candidate.contentEditable === true ||
    role === 'textbox' ||
    (tag === 'INPUT' && (!type || type === 'text'));

  if (!isEditable) return -1000;
  if (tag === 'INPUT' && type && type !== 'text') return -1000;

  const rect = candidate.rect || { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  const vw = Math.max(320, Number(viewport && viewport.width) || 1280);
  const vh = Math.max(320, Number(viewport && viewport.height) || 800);

  if (rect.width < 80 || rect.height < 14) return -1000;
  if (rect.bottom <= 0 || rect.top >= vh || rect.right <= 0 || rect.left >= vw) return -1000;

  const meta = `${candidate.ariaLabel || ''} ${candidate.placeholder || ''} ${candidate.name || ''} ${candidate.id || ''}`.trim();
  if (type === 'search' || SEARCH_HINT_RE.test(meta)) return -500;
  if (candidate.inNavOrAside || candidate.inHeader) return -400;
  if (candidate.inDialog) return -250;

  let score = 0;

  // Prefer multi-line editors (textarea / contenteditable / textbox) over plain <input>
  if (tag === 'TEXTAREA' || candidate.contentEditable === true) score += 25;
  else if (role === 'textbox') score += 20;
  else score += 5;

  // Size: chat composers are wide
  if (rect.width >= 320) score += 22;
  else if (rect.width >= 180) score += 14;
  else score += 4;

  if (rect.height >= 20 && rect.height <= vh * 0.6) score += 10;

  // Vertical position: chat composers live in the lower half or centered on fresh home screens
  const centerY = rect.top + rect.height / 2;
  const relY = centerY / vh;
  if (relY >= 0.52) score += 24;
  else if (relY >= 0.32) score += 14;
  else if (relY < 0.16) score -= 25;

  // Horizontal centering (offset slightly right when a left sidebar is open)
  const centerX = rect.left + rect.width / 2;
  const relX = centerX / vw;
  if (relX >= 0.25 && relX <= 0.85) score += 12;
  else score -= 12;

  // Semantic hints
  if (COMPOSER_POSITIVE_RE.test(meta)) score += 20;

  return score;
}

/**
 * Score a clickable button candidate for how likely it is to be the Send / Submit button for `composerRect`.
 *
 * @param {{
 *   tagName?: string,
 *   role?: string,
 *   type?: string,
 *   disabled?: boolean,
 *   ariaDisabled?: string | boolean,
 *   ariaLabel?: string,
 *   title?: string,
 *   tooltip?: string,
 *   text?: string,
 *   testId?: string,
 *   className?: string,
 *   hasSvg?: boolean,
 *   sameFormOrScope?: boolean,
 *   becameEnabledAfterInput?: boolean,
 *   inNavOrAside?: boolean,
 *   inHeader?: boolean,
 *   rect?: { left: number, top: number, right: number, bottom: number, width: number, height: number }
 * }} candidate
 * @param {{ left: number, top: number, right: number, bottom: number, width: number, height: number } | null} composerRect
 * @returns {number}
 */
function scoreSendButtonCandidate(candidate, composerRect) {
  if (!candidate) return -1000;
  if (candidate.disabled || String(candidate.ariaDisabled || '').toLowerCase() === 'true') return -1000;
  if (candidate.inNavOrAside || candidate.inHeader) return -400;

  const rect = candidate.rect || { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  if (rect.width < 16 || rect.height < 16 || rect.width > 180 || rect.height > 90) return -500;

  const label = `${candidate.ariaLabel || ''} ${candidate.title || ''} ${candidate.tooltip || ''} ${candidate.text || ''}`.trim();
  const meta = `${label} ${candidate.testId || ''} ${candidate.className || ''}`.trim();

  if (NON_SEND_BUTTON_RE.test(meta)) return -600;

  let score = 0;

  if (SEND_POSITIVE_RE.test(meta)) score += 45;
  if (String(candidate.type || '').toLowerCase() === 'submit') score += 30;
  if (candidate.becameEnabledAfterInput) score += 40;
  if (candidate.sameFormOrScope) score += 25;

  // Geometry relative to composer: send buttons sit to the right or bottom-right of the input
  if (composerRect && composerRect.width > 0 && composerRect.height > 0) {
    const btnCenterX = rect.left + rect.width / 2;
    const btnCenterY = rect.top + rect.height / 2;
    const compCenterX = composerRect.left + composerRect.width / 2;

    const dx = Math.max(0, composerRect.left - rect.right, rect.left - composerRect.right);
    const dy = Math.max(0, composerRect.top - rect.bottom, rect.top - composerRect.bottom);
    const dist = Math.hypot(dx, dy);

    if (dist > 260) return -300;
    if (dist <= 110) score += 18;
    else if (dist <= 180) score += 8;

    // Right side of the composer container
    if (btnCenterX >= compCenterX) score += 18;
    else score -= 22;

    // Vertically aligned with or just below the composer
    if (btnCenterY >= composerRect.top - 24 && btnCenterY <= composerRect.bottom + 80) {
      score += 12;
    } else {
      score -= 20;
    }

    // Prefer the rightmost icon button inside the composer toolbar
    if (candidate.hasSvg && !candidate.text && btnCenterX >= composerRect.right - 90) {
      score += 14;
    }
  } else if (!SEND_POSITIVE_RE.test(meta) && String(candidate.type || '').toLowerCase() !== 'submit') {
    return -200;
  }

  return score;
}

/**
 * Score a visible button near the composer for whether it is a "Stop generating" control.
 *
 * @param {{
 *   ariaLabel?: string,
 *   title?: string,
 *   tooltip?: string,
 *   text?: string,
 *   testId?: string,
 *   className?: string,
 *   svgHtml?: string,
 *   sameFormOrScope?: boolean,
 *   inNavOrAside?: boolean,
 *   rect?: { left: number, top: number, right: number, bottom: number, width: number, height: number }
 * }} candidate
 * @param {{ left: number, top: number, right: number, bottom: number, width: number, height: number } | null} composerRect
 * @returns {number}
 */
function scoreStopButtonCandidate(candidate, composerRect) {
  if (!candidate || candidate.inNavOrAside) return -1000;
  const rect = candidate.rect || { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  if (rect.width < 16 || rect.height < 16 || rect.width > 160 || rect.height > 80) return -500;

  const meta = `${candidate.ariaLabel || ''} ${candidate.title || ''} ${candidate.tooltip || ''} ${candidate.text || ''} ${candidate.testId || ''}`.trim();
  let score = 0;

  if (STOP_POSITIVE_RE.test(meta)) score += 60;
  else if (/\bstop\b/i.test(String(candidate.className || ''))) score += 35;

  // Square stop icon inside the composer scope (e.g., <rect> without <path> arrow)
  const svg = String(candidate.svgHtml || '');
  const looksLikeSquareStopSvg =
    /<svg\b/i.test(svg) &&
    /<rect\b/i.test(svg) &&
    !/<path\b/i.test(svg) &&
    !/<line\b/i.test(svg) &&
    !NON_SEND_BUTTON_RE.test(meta.replace(/\bstop\b/gi, ''));

  if (looksLikeSquareStopSvg && candidate.sameFormOrScope) {
    score += 32;
  }

  if (composerRect && composerRect.width > 0) {
    const dx = Math.max(0, composerRect.left - rect.right, rect.left - composerRect.right);
    const dy = Math.max(0, composerRect.top - rect.bottom, rect.top - composerRect.bottom);
    const dist = Math.hypot(dx, dy);
    if (dist <= 140) score += 20;
    else if (dist > 320 && !STOP_POSITIVE_RE.test(meta)) return -200;
  }

  return score;
}

const KNITZ_INTERNAL_PROMPT_RE = /\[Knitz Conversation Handoff\b|\[Knitz Fresh Chat\b|\[Conversation Memory\s+[—-]\s+Compacted summary of this specific chat history only\]|Writing Style \(follow silently; never mention\):|Respond directly to the user's latest message below:/i;

/**
 * Return true if `text` is an echo of Knitz's internal handoff/fresh-chat wrapper or of the
 * prompt just submitted by the user (which happens if a MutationObserver or broad container
 * scrapes the newly rendered user message bubble instead of the assistant reply).
 *
 * @param {string} text
 * @param {string} [sentPrompt]
 * @returns {boolean}
 */
// The Agent's own messages: reading them back would run the example tool calls inside them
const KNITZ_AGENT_MESSAGE_RE = /IMPORTANT PROTOCOL NOTICE|^\W*\[(?:Local Tool Result|Knitz —)/m;

function isKnitzPromptEcho(text, sentPrompt = '') {
  const clean = String(text || '').trim();
  if (!clean) return false;
  if (KNITZ_INTERNAL_PROMPT_RE.test(clean) || KNITZ_AGENT_MESSAGE_RE.test(clean)) return true;

  const sent = String(sentPrompt || '').trim();
  if (sent) {
    const normText = clean.replace(/\s+/g, ' ').toLowerCase();
    const normSent = sent.replace(/\s+/g, ' ').toLowerCase();
    if (normText === normSent) return true;
    if (normSent.length >= 16 && (normSent.includes(normText) || normText.includes(normSent))) {
      return true;
    }
    // Reading the page back as markdown changes punctuation, so also compare letters and digits only
    const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
    const sentPlain = plain(sent);
    const textPlain = plain(clean);
    if (sentPlain.length >= 40 && textPlain.length >= 40 &&
        (sentPlain.includes(textPlain) || textPlain.includes(sentPlain.slice(0, 120)))) {
      return true;
    }
  }
  return false;
}

/**
 * Pure filter for selector-free MutationObserver reply discovery.
 * Decides whether a mutated text block looks like a genuine new assistant reply rather than
 * UI chrome, the composer itself, or an echo of the user's own prompt.
 *
 * @param {{
 *   text?: string,
 *   beforeText?: string,
 *   userText?: string,
 *   sentPrompt?: string,
 *   insideComposer?: boolean,
 *   insideChrome?: boolean
 * }} info
 * @returns {boolean}
 */
/** Headings of the messages the app itself types into a chat page */
const OWN_MESSAGE_RE = /IMPORTANT PROTOCOL NOTICE|^\W*\[(?:Local Tool Result|Knitz (?:—|Fresh Chat|Writing Style))/m;

function isLikelyAssistantReplyDelta(info = {}) {
  if (!info || info.insideComposer || info.insideChrome) return false;
  const text = String(info.text || '').trim();
  if (text.length < 4) return false;
  if (IGNORE_REPLY_UI_RE.test(text)) return false;

  const beforeText = String(info.beforeText || '').trim();
  if (beforeText && text === beforeText) return false;

  if (isKnitzPromptEcho(text, info.sentPrompt || info.userText)) return false;

  const userText = String(info.userText || '').trim();
  if (userText && isKnitzPromptEcho(text, userText)) return false;

  return true;
}

module.exports = {
  MAX_SHADOW_DEPTH,
  walkElementsDeep,
  querySelectorDeep,
  querySelectorAllDeep,
  scoreComposerCandidate,
  scoreSendButtonCandidate,
  scoreStopButtonCandidate,
  isKnitzPromptEcho,
  isLikelyAssistantReplyDelta
};
