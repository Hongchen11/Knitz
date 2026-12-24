'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  MAX_MEMORY_SUMMARY_CHARS,
  MAX_CUSTOM_MEMORY_CHARS,
  FRESH_CHAT_NO_MEMORY_DIRECTIVE,
  createEmptyChatMemory,
  normalizeChatMemory,
  compileCompactedChatMemory,
  refreshChatMemory
} = require('../src/unified-chat/chat-memory.js');

const codePointLength = (s) => Array.from(s).length;

// --- createEmptyChatMemory -------------------------------------------------

test('createEmptyChatMemory returns the empty record shape', () => {
  assert.deepEqual(createEmptyChatMemory(), {
    summary: '',
    autoSummary: '',
    isCustom: false,
    turnCount: 0,
    updatedAt: null
  });
});

test('createEmptyChatMemory returns a fresh object on every call', () => {
  const a = createEmptyChatMemory();
  const b = createEmptyChatMemory();
  assert.notEqual(a, b);
  a.summary = 'mutated';
  a.turnCount = 99;
  assert.equal(b.summary, '');
  assert.equal(b.turnCount, 0);
});

// --- normalizeChatMemory: invalid input ------------------------------------

test('normalizeChatMemory maps non-object input to the empty record', () => {
  for (const raw of [null, undefined, 'memory', 42, true]) {
    assert.deepEqual(normalizeChatMemory(raw), createEmptyChatMemory(), String(raw));
  }
});

test('normalizeChatMemory tolerates an empty / partial object', () => {
  assert.deepEqual(normalizeChatMemory({}), createEmptyChatMemory());
  assert.deepEqual(normalizeChatMemory([]), createEmptyChatMemory());
  const partial = normalizeChatMemory({ turnCount: 3 });
  assert.equal(partial.turnCount, 3);
  assert.equal(partial.summary, '');
  assert.equal(partial.updatedAt, null);
});

// --- normalizeChatMemory: trimming and fallbacks ---------------------------

test('normalizeChatMemory trims summary and autoSummary', () => {
  const rec = normalizeChatMemory({ summary: '  hello world  ', autoSummary: '\n auto notes \t' });
  assert.equal(rec.summary, 'hello world');
  assert.equal(rec.autoSummary, 'auto notes');
  assert.equal(rec.isCustom, false);
});

test('normalizeChatMemory falls back to autoSummary only when summary is falsy', () => {
  for (const summary of ['', null, undefined]) {
    const rec = normalizeChatMemory({ summary, autoSummary: '  generated summary ' });
    assert.equal(rec.summary, 'generated summary', String(summary));
    assert.equal(rec.autoSummary, 'generated summary');
  }
  // A whitespace-only summary is truthy, so it wins over autoSummary and
  // then trims down to empty instead of falling back.
  const blank = normalizeChatMemory({ summary: '   ', autoSummary: 'generated summary' });
  assert.equal(blank.summary, '');
  assert.equal(blank.autoSummary, 'generated summary');
});

test('normalizeChatMemory backfills autoSummary from a non-custom summary', () => {
  const rec = normalizeChatMemory({ summary: 'only summary' });
  assert.equal(rec.summary, 'only summary');
  assert.equal(rec.autoSummary, 'only summary');
});

test('normalizeChatMemory keeps a custom summary separate from autoSummary', () => {
  const rec = normalizeChatMemory({
    summary: '  my own notes ',
    autoSummary: ' generated notes ',
    isCustom: true
  });
  assert.equal(rec.isCustom, true);
  assert.equal(rec.summary, 'my own notes');
  assert.equal(rec.autoSummary, 'generated notes');
});

test('normalizeChatMemory does not backfill autoSummary for custom memory', () => {
  const rec = normalizeChatMemory({ summary: 'custom only', isCustom: true });
  assert.equal(rec.isCustom, true);
  assert.equal(rec.summary, 'custom only');
  assert.equal(rec.autoSummary, '');
});

test('normalizeChatMemory drops isCustom when the custom summary is blank or not a string', () => {
  const blank = normalizeChatMemory({ summary: '   ', autoSummary: 'auto', isCustom: true });
  assert.equal(blank.isCustom, false);
  // Whitespace-only summary does not fall back to autoSummary (see above).
  assert.equal(blank.summary, '');
  assert.equal(blank.autoSummary, 'auto');

  const nonString = normalizeChatMemory({ summary: 123, autoSummary: 'auto', isCustom: true });
  assert.equal(nonString.isCustom, false);
  // A truthy non-string summary is still coerced rather than discarded.
  assert.equal(nonString.summary, '123');
});

// --- normalizeChatMemory: MAX bounds ---------------------------------------

test('normalizeChatMemory caps auto and non-custom summaries at MAX_MEMORY_SUMMARY_CHARS', () => {
  assert.equal(MAX_MEMORY_SUMMARY_CHARS, 1800);
  const rec = normalizeChatMemory({
    summary: 'a'.repeat(MAX_MEMORY_SUMMARY_CHARS + 500),
    autoSummary: 'b'.repeat(MAX_MEMORY_SUMMARY_CHARS + 500)
  });
  assert.equal(codePointLength(rec.summary), MAX_MEMORY_SUMMARY_CHARS);
  assert.equal(codePointLength(rec.autoSummary), MAX_MEMORY_SUMMARY_CHARS);
});

test('normalizeChatMemory allows custom summaries up to MAX_CUSTOM_MEMORY_CHARS', () => {
  assert.equal(MAX_CUSTOM_MEMORY_CHARS, 3000);
  const rec = normalizeChatMemory({
    summary: 'c'.repeat(MAX_CUSTOM_MEMORY_CHARS + 500),
    isCustom: true
  });
  assert.equal(codePointLength(rec.summary), MAX_CUSTOM_MEMORY_CHARS);
});

test('normalizeChatMemory caps by code points without splitting emoji', () => {
  const rec = normalizeChatMemory({ summary: '😀'.repeat(MAX_MEMORY_SUMMARY_CHARS + 200) });
  assert.equal(codePointLength(rec.summary), MAX_MEMORY_SUMMARY_CHARS);
  assert.ok(!rec.summary.includes('�'));
});

test('normalizeChatMemory slices before trimming, so leading spaces eat into the cap', () => {
  const rec = normalizeChatMemory({ summary: `  ${'a'.repeat(MAX_MEMORY_SUMMARY_CHARS + 200)}` });
  assert.equal(codePointLength(rec.summary), MAX_MEMORY_SUMMARY_CHARS - 2);
});

// --- normalizeChatMemory: numeric fields -----------------------------------

test('normalizeChatMemory sanitizes turnCount', () => {
  assert.equal(normalizeChatMemory({ turnCount: 7 }).turnCount, 7);
  assert.equal(normalizeChatMemory({ turnCount: '7' }).turnCount, 7);
  assert.equal(normalizeChatMemory({ turnCount: -3 }).turnCount, 0);
  assert.equal(normalizeChatMemory({ turnCount: 'abc' }).turnCount, 0);
  assert.equal(normalizeChatMemory({ turnCount: NaN }).turnCount, 0);
  // Fractional counts are preserved as-is (no flooring).
  assert.equal(normalizeChatMemory({ turnCount: 3.5 }).turnCount, 3.5);
});

test('normalizeChatMemory sanitizes updatedAt', () => {
  assert.equal(normalizeChatMemory({ updatedAt: 1700000000000 }).updatedAt, 1700000000000);
  assert.equal(normalizeChatMemory({ updatedAt: '1700000000000' }).updatedAt, 1700000000000);
  assert.equal(normalizeChatMemory({ updatedAt: 0 }).updatedAt, null);
  assert.equal(normalizeChatMemory({ updatedAt: 'soon' }).updatedAt, null);
  assert.equal(normalizeChatMemory({}).updatedAt, null);
});

// --- compileCompactedChatMemory: empty inputs ------------------------------

test('compileCompactedChatMemory returns empty string for empty chats', () => {
  assert.equal(compileCompactedChatMemory(null), '');
  assert.equal(compileCompactedChatMemory({}), '');
  assert.equal(compileCompactedChatMemory({ messages: [] }), '');
  assert.equal(compileCompactedChatMemory({ messages: 'not-an-array' }), '');
});

test('compileCompactedChatMemory ignores blank, unknown-role, and null messages', () => {
  const chat = {
    messages: [
      null,
      { role: 'user', text: '   ' },
      { role: 'assistant', text: '' },
      { role: 'system', text: 'system prompt that must not leak' }
    ]
  };
  assert.equal(compileCompactedChatMemory(chat), '');
});

// --- compileCompactedChatMemory: structure ---------------------------------

test('compileCompactedChatMemory summarises a single unanswered prompt as Topic only', () => {
  const out = compileCompactedChatMemory({
    messages: [{ role: 'user', text: 'Plan a trip to Kyoto' }]
  });
  assert.equal(out, 'Topic: Plan a trip to Kyoto');
});

test('compileCompactedChatMemory adds Latest state for a single exchange', () => {
  const out = compileCompactedChatMemory({
    messages: [
      { role: 'user', text: 'Plan a trip to Kyoto' },
      { role: 'assistant', text: 'Start with Arashiyama in the morning.' }
    ]
  });
  assert.match(out, /^Topic: Plan a trip to Kyoto$/m);
  assert.match(out, /^Latest state: Plan a trip to Kyoto -> Start with Arashiyama in the morning\.$/m);
  assert.ok(!out.includes('History highlights:'));
});

test('compileCompactedChatMemory prefers assistant displayMarkdown over text', () => {
  const out = compileCompactedChatMemory({
    messages: [
      { role: 'user', text: 'Summarise the report' },
      { role: 'assistant', text: 'raw fallback text', displayMarkdown: 'Rendered **summary** here' }
    ]
  });
  assert.ok(out.includes('Rendered summary here'));
  assert.ok(!out.includes('raw fallback text'));
});

test('compileCompactedChatMemory lists history highlights and marks an awaiting reply', () => {
  const out = compileCompactedChatMemory({
    messages: [
      { role: 'user', text: 'First question about trains' },
      { role: 'assistant', text: 'Trains run every ten minutes.' },
      { role: 'user', text: 'Second question about hotels' },
      { role: 'assistant', text: 'Stay near the station.' },
      { role: 'user', text: 'Third question about food' }
    ]
  });
  assert.ok(out.includes('History highlights:'));
  assert.ok(out.includes('- First question about trains -> Trains run every ten minutes.'));
  assert.ok(out.includes('- Second question about hotels -> Stay near the station.'));
  assert.ok(out.includes('Latest state: Third question about food (awaiting reply)'));
});

test('compileCompactedChatMemory uses the chat title as topic for assistant-only chats', () => {
  const out = compileCompactedChatMemory({
    title: 'Imported conversation',
    messages: [{ role: 'assistant', text: 'An orphaned assistant reply.' }]
  });
  assert.equal(out, 'Topic: Imported conversation');
  // Without a title there is nothing to anchor on, even with assistant text.
  assert.equal(
    compileCompactedChatMemory({ messages: [{ role: 'assistant', text: 'Orphan reply.' }] }),
    ''
  );
});

// --- compileCompactedChatMemory: preserved facts ---------------------------

test('compileCompactedChatMemory preserves user decisions and preferences', () => {
  const out = compileCompactedChatMemory({
    messages: [
      {
        role: 'user',
        text: 'Always write in Traditional Chinese. Prefer short answers. What is the capital of Japan?'
      },
      { role: 'assistant', text: 'Tokyo.' }
    ]
  });
  assert.ok(out.includes('Key choices:'));
  assert.ok(out.includes('Always write in Traditional Chinese'));
  assert.ok(out.includes('Prefer short answers'));
});

test('compileCompactedChatMemory only extracts decisions from user messages', () => {
  const out = compileCompactedChatMemory({
    messages: [
      { role: 'user', text: 'Tell me about sorting algorithms' },
      { role: 'assistant', text: 'You must always prefer quicksort for large inputs.' }
    ]
  });
  assert.ok(!out.includes('Key choices:'));
});

test('compileCompactedChatMemory dedupes decisions and caps them at five', () => {
  const cues = [
    'Always use metric units please.',
    'Always use metric units please.',
    'Never use imperial units here.',
    'Prefer bullet lists over paragraphs.',
    'Make sure headings stay short.',
    'Avoid tables in final answers.',
    'Always cite sources for claims.',
    'Never guess at missing numbers.'
  ];
  const out = compileCompactedChatMemory({
    messages: [
      { role: 'user', text: cues.join(' ') },
      { role: 'assistant', text: 'Understood.' }
    ]
  });
  const keyLine = out.split('\n').find((l) => l.startsWith('Key choices:'));
  assert.ok(keyLine);
  const choices = keyLine.replace('Key choices: ', '').split('; ');
  assert.equal(choices.length, 5);
  assert.equal(choices.filter((c) => c.includes('metric units')).length, 1);
});

test('compileCompactedChatMemory lists up to five artifacts, falling back to filename', () => {
  const artifacts = [
    { title: 'Budget sheet' },
    { filename: 'notes.md' },
    { title: '  ' },
    { title: 'Diagram' },
    { title: 'Slides' },
    { title: 'Report' },
    { title: 'Overflow artifact' }
  ];
  const out = compileCompactedChatMemory(
    {
      messages: [
        { role: 'user', text: 'Build the project files' },
        { role: 'assistant', text: 'Done.' }
      ]
    },
    artifacts
  );
  // The list is sliced to five entries before blank names are filtered out,
  // so the blank-titled entry consumes a slot and only four names survive.
  assert.ok(out.includes('Created in this chat: Budget sheet, notes.md, Diagram, Slides'));
  assert.ok(!out.includes('Report'));
  assert.ok(!out.includes('Overflow artifact'));
});

// --- compileCompactedChatMemory: condensing and truncation -----------------

test('compileCompactedChatMemory strips code blocks, artifacts, and markdown decoration', () => {
  const out = compileCompactedChatMemory({
    messages: [
      { role: 'user', text: 'Show me the **plan** please' },
      {
        role: 'assistant',
        displayMarkdown:
          'Sure, here is the plan:\n```js\nconst secret = 1;\n```\n<antArtifact title="x">body</antArtifact> **Done** now.'
      }
    ]
  });
  assert.ok(out.includes('[code]'));
  assert.ok(out.includes('[artifact]'));
  assert.ok(!out.includes('const secret'));
  assert.ok(!out.includes('**'));
});

test('compileCompactedChatMemory truncates a long first prompt in the Topic line', () => {
  const longPrompt = `Explain ${'very detailed background '.repeat(30)}please`;
  const out = compileCompactedChatMemory({
    messages: [{ role: 'user', text: longPrompt }]
  });
  const topicLine = out.split('\n')[0];
  assert.ok(topicLine.startsWith('Topic: Explain'));
  assert.ok(topicLine.endsWith('…'));
  // 170 condensed chars + the "Topic: " prefix.
  assert.ok(codePointLength(topicLine) <= 177);
});

test('compileCompactedChatMemory never exceeds MAX_MEMORY_SUMMARY_CHARS', () => {
  const messages = [];
  for (let i = 0; i < 40; i++) {
    messages.push({ role: 'user', text: `Question ${i} ${'with lots of extra context '.repeat(10)}` });
    messages.push({ role: 'assistant', text: `Answer ${i} ${'with lots of extra detail '.repeat(10)}` });
  }
  const out = compileCompactedChatMemory({ messages });
  assert.ok(out.length > 0);
  assert.ok(codePointLength(out) <= MAX_MEMORY_SUMMARY_CHARS);
});

test('compileCompactedChatMemory samples long histories, keeping earliest and latest', () => {
  const messages = [];
  for (let i = 1; i <= 10; i++) {
    const tag = String(i).padStart(2, '0');
    messages.push({ role: 'user', text: `Question marker${tag} about the project` });
    messages.push({ role: 'assistant', text: `Answer marker${tag} with details.` });
  }
  const out = compileCompactedChatMemory({ messages });
  assert.ok(out.includes('marker01'), 'earliest exchange kept');
  assert.ok(out.includes('marker09'), 'recent exchange kept in highlights');
  assert.ok(out.includes('Latest state: Question marker10'));
  assert.ok(!out.includes('marker02'), 'unsampled middle exchange dropped');
  assert.ok(!out.includes('marker05'), 'unsampled middle exchange dropped');
});

// --- refreshChatMemory ------------------------------------------------------

test('refreshChatMemory compiles autoSummary and writes it back onto the chat', () => {
  const chat = {
    messages: [
      { role: 'user', text: 'Plan a trip to Kyoto' },
      { role: 'assistant', text: 'Start with Arashiyama.' }
    ],
    memory: { summary: 'stale summary', autoSummary: 'stale summary', isCustom: false, turnCount: 0, updatedAt: 111 }
  };
  const before = Date.now();
  const next = refreshChatMemory(chat);
  const after = Date.now();

  assert.equal(chat.memory, next);
  assert.equal(next.isCustom, false);
  assert.equal(next.summary, next.autoSummary);
  assert.ok(next.summary.includes('Topic: Plan a trip to Kyoto'));
  assert.equal(next.turnCount, 2);
  assert.ok(next.updatedAt >= before && next.updatedAt <= after);
});

test('refreshChatMemory preserves custom memory while recomputing autoSummary', () => {
  const chat = {
    messages: [
      { role: 'user', text: 'Always answer in Traditional Chinese please.' },
      { role: 'assistant', text: '好的，沒問題。' }
    ],
    memory: {
      summary: '  My hand-written notes about this chat. ',
      autoSummary: 'old generated summary',
      isCustom: true,
      turnCount: 1,
      updatedAt: 111
    }
  };
  const next = refreshChatMemory(chat);
  assert.equal(next.isCustom, true);
  assert.equal(next.summary, 'My hand-written notes about this chat.');
  assert.notEqual(next.autoSummary, 'old generated summary');
  assert.ok(next.autoSummary.includes('Key choices:'));
  assert.equal(next.turnCount, 2);
  assert.ok(next.updatedAt > 111);
});

test('refreshChatMemory does not preserve a blank custom summary', () => {
  const chat = {
    messages: [
      { role: 'user', text: 'Hello there, general question' },
      { role: 'assistant', text: 'General answer.' }
    ],
    memory: { summary: '   ', autoSummary: 'old', isCustom: true, turnCount: 0, updatedAt: 111 }
  };
  const next = refreshChatMemory(chat);
  assert.equal(next.isCustom, false);
  assert.equal(next.summary, next.autoSummary);
  assert.ok(next.summary.includes('Topic: Hello there, general question'));
});

test('refreshChatMemory passes artifacts through to the auto summary', () => {
  const chat = {
    messages: [
      { role: 'user', text: 'Make me a spreadsheet' },
      { role: 'assistant', text: 'Created it.' }
    ],
    memory: { summary: 'custom notes', isCustom: true }
  };
  const next = refreshChatMemory(chat, [{ title: 'Budget sheet' }]);
  assert.equal(next.summary, 'custom notes');
  assert.ok(next.autoSummary.includes('Created in this chat: Budget sheet'));
});

test('refreshChatMemory on an empty chat yields an empty, unstamped record', () => {
  const chat = { messages: [] };
  const next = refreshChatMemory(chat);
  assert.deepEqual(next, createEmptyChatMemory());
  assert.equal(chat.memory, next);
});

test('refreshChatMemory keeps the previous stamp when an empty non-custom chat is refreshed', () => {
  const chat = {
    messages: [],
    memory: { summary: 'old summary', autoSummary: 'old summary', isCustom: false, turnCount: 4, updatedAt: 123456 }
  };
  const next = refreshChatMemory(chat);
  assert.equal(next.summary, '');
  assert.equal(next.autoSummary, '');
  assert.equal(next.turnCount, 0);
  assert.equal(next.updatedAt, 123456);
});

test('refreshChatMemory preserves custom memory on an empty chat and restamps it', () => {
  const chat = {
    messages: [],
    memory: { summary: 'keep me', autoSummary: 'old', isCustom: true, turnCount: 4, updatedAt: 111 }
  };
  const before = Date.now();
  const next = refreshChatMemory(chat);
  assert.equal(next.isCustom, true);
  assert.equal(next.summary, 'keep me');
  assert.equal(next.autoSummary, '');
  assert.equal(next.turnCount, 0);
  assert.ok(next.updatedAt >= before);
});

test('refreshChatMemory counts every message in turnCount and tolerates a null chat', () => {
  const chat = {
    messages: [
      { role: 'system', text: 'prompt' },
      { role: 'user', text: 'A real question here' },
      { role: 'assistant', text: 'A real answer.' }
    ]
  };
  assert.equal(refreshChatMemory(chat).turnCount, 3);
  assert.deepEqual(refreshChatMemory(null), createEmptyChatMemory());
});

// --- FRESH_CHAT_NO_MEMORY_DIRECTIVE ----------------------------------------

test('FRESH_CHAT_NO_MEMORY_DIRECTIVE forbids using memory outside the thread', () => {
  assert.equal(typeof FRESH_CHAT_NO_MEMORY_DIRECTIVE, 'string');
  assert.ok(FRESH_CHAT_NO_MEMORY_DIRECTIVE.startsWith('[Knitz Fresh Chat'));
  assert.ok(FRESH_CHAT_NO_MEMORY_DIRECTIVE.endsWith(']'));
  assert.match(FRESH_CHAT_NO_MEMORY_DIRECTIVE, /start completely fresh/i);
  assert.match(FRESH_CHAT_NO_MEMORY_DIRECTIVE, /do NOT access, search, or reference/i);
  assert.match(FRESH_CHAT_NO_MEMORY_DIRECTIVE, /saved account memories/i);
  assert.match(FRESH_CHAT_NO_MEMORY_DIRECTIVE, /profile\/bio facts/i);
  assert.match(FRESH_CHAT_NO_MEMORY_DIRECTIVE, /past conversations outside this thread/i);
  assert.match(FRESH_CHAT_NO_MEMORY_DIRECTIVE, /strictly on what is shared in this chat/i);
});
