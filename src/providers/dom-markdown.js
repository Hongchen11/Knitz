// @ts-check
'use strict';

/**
 * Turn a rendered AI reply back into markdown without losing content: tables, links, maths,
 * code editors, nested lists, quotes and open shadow roots. Used by both the Agent and Knitz-V1
 * readers in preload-ai.js. No Electron or Node imports, so it can be bundled for the sandbox.
 */

const CODE_LANG_RE = /^(?:agent_tool|json|html|css|js|jsx|javascript|ts|tsx|typescript|python|py|bash|sh|shell|powershell|sql|yaml|xml|svg|java|c|cpp|c\+\+|c#|csharp|go|rust|php|ruby|kotlin|swift|markdown|md|text|plaintext)$/;
const REASONING_SUMMARY_RE = /\b(?:think|thinking|thought|thoughts|reasoning|reasoned)\b/i;

/** Clone a node with the contents of open shadow roots placed where the page shows them. */
function cloneWithShadow(node) {
  const hasShadow = node.shadowRoot ||
    (node.querySelectorAll && Array.from(node.querySelectorAll('*')).some((el) => el.shadowRoot));
  if (!hasShadow) return node.cloneNode(true);

  const copy = (cur) => {
    if (cur.nodeType !== 1) return cur.cloneNode(true);
    const tag = cur.tagName;
    if (tag === 'SLOT' && typeof cur.assignedNodes === 'function') {
      const assigned = cur.assignedNodes();
      const wrap = cur.ownerDocument.createElement('span');
      for (const n of assigned.length > 0 ? assigned : Array.from(cur.childNodes)) wrap.appendChild(copy(n));
      return wrap;
    }
    const out = cur.cloneNode(false);
    const source = cur.shadowRoot || cur;
    for (const child of Array.from(source.childNodes)) {
      if (child.nodeType === 1 && /^(?:STYLE|SCRIPT|LINK|TEMPLATE)$/.test(child.tagName)) continue;
      out.appendChild(copy(child));
    }
    return out;
  };
  return copy(node);
}

/** Text of a code block. Code editors put each line in its own element with no newline between. */
function readCodeText(host) {
  if (!host) return '';
  const lines = host.querySelectorAll('.cm-line');
  const raw = lines.length > 0
    ? Array.from(lines).map((l) => l.textContent || '').join('\n')
    : host.textContent || '';
  return raw.replace(/[\u200B\uFEFF]/g, '').replace(/\u00A0/g, ' ').trimEnd();
}

function escapeCell(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|');
}

/** @param {string[][]} rows first row is the header */
function rowsToMarkdownTable(rows) {
  const clean = rows.filter((r) => r.length > 0);
  if (clean.length === 0) return '';
  const width = Math.max(...clean.map((r) => r.length));
  const line = (r) => `| ${Array.from({ length: width }, (_, i) => escapeCell(r[i])).join(' | ')} |`;
  return [line(clean[0]), `|${' --- |'.repeat(width)}`, ...clean.slice(1).map(line)].join('\n');
}

/** Keep the address of a link, unless its text already is that address. */
function linkToMarkdown(text, href) {
  const label = String(text || '').replace(/\s+/g, ' ').trim();
  const url = String(href || '').trim();
  if (!label || !/^https?:\/\//i.test(url)) return label;
  const bare = (s) => s.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');
  if (bare(label) === bare(url)) return label;
  return `[${label.replace(/([[\]])/g, '\\$1')}](${url.replace(/\(/g, '%28').replace(/\)/g, '%29')})`;
}

/**
 * Assistant messages that make up the newest reply. A reply can be split into several messages
 * (text, tool use, more text), so walk back until a user message sits in between.
 */
function collectLatestReplyNodes(assistantNodes, userNodes) {
  const all = Array.from(assistantNodes || []);
  const nodes = all.filter((n) => !all.some((o) => o !== n && o.contains(n)));
  if (nodes.length === 0) return [];
  const users = Array.from(userNodes || []);
  const out = [nodes[nodes.length - 1]];
  if (users.length === 0) return out;
  const FOLLOWING = 4;
  for (let i = nodes.length - 2; i >= 0; i--) {
    const next = out[0];
    const split = users.some((u) =>
      (nodes[i].compareDocumentPosition(u) & FOLLOWING) && (u.compareDocumentPosition(next) & FOLLOWING));
    if (split) break;
    out.unshift(nodes[i]);
  }
  return out;
}

/**
 * Rewrite a cloned reply so reading its innerText gives markdown. Blocks whose exact text matters
 * are swapped for tokens; call the returned function on the final text to put them back.
 * @param {Element} clone
 * @param {{ editorTexts?: string[] }} [options] full text of each code editor, in page order
 */
function annotateMarkdown(clone, { editorTexts = [] } = {}) {
  const doc = clone.ownerDocument;
  const text = (s) => doc.createTextNode(s);
  const blocks = [];
  const token = (value) => {
    blocks.push(value);
    return `@@FENCE${blocks.length - 1}@@`;
  };
  const wrap = (el, mark) => {
    if (!(el.textContent || '').trim()) return;
    el.insertBefore(text(mark), el.firstChild);
    el.appendChild(text(mark));
  };

  // Code first, so nothing below touches it
  const editors = Array.from(clone.querySelectorAll('.cm-content'));
  /** @type {Element[]} */
  const codeHosts = Array.from(clone.querySelectorAll('pre'));
  for (const ed of editors) {
    if (!ed.closest('pre')) codeHosts.push(ed.closest('.cm-editor') || ed);
  }
  for (const host of codeHosts) {
    const codeEl = host.querySelector('code') || host.querySelector('.cm-content');
    const editorIdx = codeEl ? editors.indexOf(codeEl) : editors.indexOf(host);
    const rendered = readCodeText(codeEl || host);
    const full = editorIdx >= 0 ? String(editorTexts[editorIdx] || '').trimEnd() : '';
    const langMatch = String((codeEl && codeEl.getAttribute('class')) || '').match(/language-([a-z0-9_+#-]+)/i);
    let lang = langMatch ? langMatch[1].toLowerCase() : '';
    if (!lang && codeEl) {
      // The language label sits in a header bar inside the block, before the code
      const header = Array.from(host.querySelectorAll('div, span'))
        .find((n) => n.children.length === 0 && !codeEl.contains(n) && (n.textContent || '').trim());
      const first = header ? header.textContent.trim().split(/\s+/)[0].toLowerCase() : '';
      if (CODE_LANG_RE.test(first)) lang = first;
    }
    // The header naming the language can sit just outside the block: move it onto the fence
    for (let el = host; el && el !== clone; el = el.parentElement) {
      const prev = el.previousElementSibling;
      if (!prev) continue;
      const label = (prev.textContent || '').trim().toLowerCase();
      if (lang ? label === lang : CODE_LANG_RE.test(label)) {
        lang = label;
        prev.remove();
      }
      break;
    }
    host.replaceWith(text(token(`\n\`\`\`${lang}\n${full.length > rendered.length ? full : rendered}\n\`\`\`\n`)));
  }

  // Maths: use the original TeX, since the drawn version repeats every symbol
  for (const el of Array.from(clone.querySelectorAll('[data-math], .katex, mjx-container, math'))) {
    if (!clone.contains(el)) continue;
    const annotation = el.querySelector('annotation[encoding="application/x-tex"]');
    const tex = (el.getAttribute('data-math') || (annotation && annotation.textContent) || '').trim();
    if (!tex) continue;
    const isBlock = Boolean(el.closest('.katex-display, .math-block, mjx-container[display="true"], math[display="block"]'));
    el.replaceWith(text(token(isBlock ? `\n$$\n${tex}\n$$\n` : `$${tex}$`)));
  }

  for (const d of clone.querySelectorAll('details')) {
    const summary = d.querySelector('summary');
    if (!summary || !REASONING_SUMMARY_RE.test(summary.textContent || '')) d.setAttribute('open', '');
  }
  for (const c of clone.querySelectorAll('code')) wrap(c, '`');
  for (const s of clone.querySelectorAll('strong, b')) {
    if (!s.closest('h1, h2, h3, h4, h5, h6')) wrap(s, '**');
  }
  for (const s of clone.querySelectorAll('em')) wrap(s, '*');
  for (const s of clone.querySelectorAll('del, s')) wrap(s, '~~');
  for (const a of Array.from(clone.querySelectorAll('a[href]'))) {
    // A link around whole blocks (a card) keeps its layout; only plain text links are rewritten
    if (a.querySelector('div, p, ul, ol, table, h1, h2, h3, h4, h5, h6')) continue;
    const md = linkToMarkdown(a.textContent, a.getAttribute('href'));
    if (md) a.replaceWith(text(md));
  }
  /** @type {HTMLInputElement[]} */
  const checkboxes = Array.from(clone.querySelectorAll('li input[type="checkbox"]'));
  for (const box of checkboxes) {
    box.replaceWith(text(box.checked || box.hasAttribute('checked') ? '[x] ' : '[ ] '));
  }
  for (const h of clone.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    h.insertBefore(text('#'.repeat(Math.min(4, Number(h.tagName[1]))) + ' '), h.firstChild);
  }

  // Tables before lists and quotes, so markers inside cells stay on one line
  for (const table of Array.from(clone.querySelectorAll('table'))) {
    if (!clone.contains(table) || (table.parentElement && table.parentElement.closest('table'))) continue;
    for (const br of Array.from(table.querySelectorAll('br'))) br.replaceWith(text(' '));
    const rows = Array.from(table.querySelectorAll('tr'))
      .filter((tr) => tr.closest('table') === table)
      .map((tr) => Array.from(tr.children).map((cell) => cell.textContent || ''));
    const md = rowsToMarkdownTable(rows);
    if (md) table.replaceWith(text(token(`\n${md}\n`)));
  }

  for (const list of clone.querySelectorAll('ul,ol')) {
    let depth = 0;
    for (let p = list.parentElement; p && p !== clone; p = p.parentElement) {
      if (p.tagName === 'UL' || p.tagName === 'OL') depth++;
    }
    let n = Number(list.getAttribute('start')) || 1;
    for (const li of Array.from(list.children)) {
      if (li.tagName !== 'LI') continue;
      // The marker goes on the line of text, even when the site wraps it in layers of divs
      let host = li;
      while (host.firstElementChild && /^(?:DIV|P)$/.test(host.firstElementChild.tagName) && host.firstChild === host.firstElementChild) {
        host = host.firstElementChild;
      }
      const marker = list.tagName === 'OL' ? `${n++}. ` : '- ';
      host.insertBefore(text(`${depth > 0 ? `@@IND${depth}@@` : ''}${marker}`), host.firstChild);
    }
  }
  for (const q of clone.querySelectorAll('blockquote')) {
    const kids = Array.from(q.children).filter((k) => /^(?:P|DIV|H[1-6])$/.test(k.tagName));
    for (const host of kids.length > 0 ? kids : [q]) host.insertBefore(text('> '), host.firstChild);
  }
  for (const hr of Array.from(clone.querySelectorAll('hr'))) {
    const line = doc.createElement('div');
    line.textContent = '---';
    hr.replaceWith(line);
  }

  return (rendered) => {
    let out = String(rendered || '').replace(/@@IND(\d+)@@/g, (_, d) => '   '.repeat(Number(d)));
    // A table cell can hold a maths or code token, so restore until none are left
    for (let i = 0; i < 3 && /@@FENCE\d+@@/.test(out); i++) {
      out = out.replace(/@@FENCE(\d+)@@/g, (_, idx) => blocks[Number(idx)] || '');
    }
    return out;
  };
}

module.exports = {
  cloneWithShadow,
  readCodeText,
  rowsToMarkdownTable,
  linkToMarkdown,
  collectLatestReplyNodes,
  annotateMarkdown
};
