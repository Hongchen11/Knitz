'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { rowsToMarkdownTable, linkToMarkdown, collectLatestReplyNodes, readCodeText } = require('../src/providers/dom-markdown');

test('tables keep every cell and escape pipes', () => {
  assert.equal(
    rowsToMarkdownTable([['Name', 'Value'], ['a|b', '1\n2'], ['short']]),
    '| Name | Value |\n| --- | --- |\n| a\\|b | 1 2 |\n| short |  |'
  );
  assert.equal(rowsToMarkdownTable([[]]), '');
});

test('links keep their address, but plain addresses are left alone so tool JSON stays valid', () => {
  assert.equal(linkToMarkdown('Docs', 'https://example.com/a_(b)'), '[Docs](https://example.com/a_%28b%29)');
  assert.equal(linkToMarkdown('https://example.com', 'https://example.com/'), 'https://example.com');
  assert.equal(linkToMarkdown('example.com', 'https://www.example.com/'), 'example.com');
  assert.equal(linkToMarkdown('Run', 'javascript:alert(1)'), 'Run');
});

test('a reply split into several messages is read whole, without the previous reply', () => {
  const node = (pos) => ({
    pos,
    contains(o) { return o === this; },
    compareDocumentPosition(o) { return o.pos > pos ? 4 : 2; }
  });
  const [u1, a1, u2, a2, a3] = [1, 2, 3, 4, 5].map(node);
  assert.deepEqual(collectLatestReplyNodes([a1, a2, a3], [u1, u2]), [a2, a3]);
  assert.deepEqual(collectLatestReplyNodes([a1], [u1, u2]), [a1], 'no reply yet: still the earlier one');
  assert.deepEqual(collectLatestReplyNodes([a1, a2, a3], []), [a3], 'unknown user messages: newest only');
  assert.deepEqual(collectLatestReplyNodes([], [u1]), []);
});

test('code editor lines keep their line breaks', () => {
  const host = { querySelectorAll: () => [{ textContent: 'def f():' }, { textContent: '    return 1' }] };
  assert.equal(readCodeText(host), 'def f():\n    return 1');
});

test('the sent prompt shown back by the page is never taken as the reply', () => {
  const { isLikelyAssistantReplyDelta } = require('../src/providers/dom-heuristics');
  const sentPrompt = '[Knitz Writing Style] be direct [/Knitz Writing Style]\n\nList three fruits in a table, please.';
  assert.equal(isLikelyAssistantReplyDelta({ text: `You said:\n${sentPrompt}`, sentPrompt }), false);
  assert.equal(isLikelyAssistantReplyDelta({ text: '> ' + sentPrompt.replace(/\n\n/g, '\n') + '\nPasted', sentPrompt }), false);
  assert.equal(isLikelyAssistantReplyDelta({ text: '> [Knitz — Local Multi-AI Coding Agent]\n```agent_tool\n{}\n```' }), false);
  assert.equal(isLikelyAssistantReplyDelta({ text: '[Local Tool Result]\n{"status":"applied"}' }), false);
  assert.equal(isLikelyAssistantReplyDelta({ text: 'Apple, banana and lime.', sentPrompt }), true);
});
