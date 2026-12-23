'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  STOP_WORDS,
  tokenizeForRelevance,
  extractCodeSymbols,
  summarizeTurnOneLine,
  isAssetExplicitlyReferenced,
  isImageAsset,
  hasImplicitModificationIntent,
  isBinaryDocumentFilename,
  assistantReportsMissingFiles,
  findReferencedArtifactKeys
} = require('../src/handoff/relevance');

test('STOP_WORDS is a Set of common filler words', () => {
  assert.ok(STOP_WORDS instanceof Set);
  for (const word of ['the', 'please', 'continue']) {
    assert.ok(STOP_WORDS.has(word), `expected STOP_WORDS to contain "${word}"`);
  }
  assert.ok(!STOP_WORDS.has('sidebar'));
});

test('tokenizeForRelevance splits camelCase, lowercases, and drops stop words', () => {
  assert.deepEqual(
    tokenizeForRelevance('Please update the SidebarLayout and the sidebar layout'),
    ['sidebar', 'layout']
  );
});

test('tokenizeForRelevance keeps paths and dotted names, trims edge punctuation', () => {
  assert.deepEqual(
    tokenizeForRelevance('Check ./src/handoff/relevance.js, then relevance.js again.'),
    ['check', 'src/handoff/relevance.js', 'relevance.js', 'again']
  );
});

test('tokenizeForRelevance deduplicates and rejects non-string input', () => {
  assert.deepEqual(tokenizeForRelevance('alpha alpha beta'), ['alpha', 'beta']);
  assert.deepEqual(tokenizeForRelevance(''), []);
  assert.deepEqual(tokenizeForRelevance(null), []);
  assert.deepEqual(tokenizeForRelevance(42), []);
});

test('extractCodeSymbols finds functions, classes, consts, and Python defs', () => {
  const code = [
    'function renderSidebar() {}',
    'class ChatMemory {}',
    'const MAX_RETRIES = 3;',
    'def build_report():',
    '    pass'
  ].join('\n');
  const symbols = extractCodeSymbols(code);
  for (const name of ['renderSidebar', 'ChatMemory', 'MAX_RETRIES', 'build_report']) {
    assert.ok(symbols.includes(name), `expected symbols to include "${name}"`);
  }
});

test('extractCodeSymbols finds HTML ids/classes and CSS selectors', () => {
  const code = '<div id="main-panel" class="card highlighted"></div>\n.sidebar-nav { color: red; }';
  const symbols = extractCodeSymbols(code);
  for (const name of ['main-panel', 'card', 'highlighted', 'sidebar-nav']) {
    assert.ok(symbols.includes(name), `expected symbols to include "${name}"`);
  }
});

test('extractCodeSymbols skips short names and caps the result at 40', () => {
  assert.deepEqual(extractCodeSymbols('const ab = 1;'), []);
  assert.deepEqual(extractCodeSymbols(''), []);
  assert.deepEqual(extractCodeSymbols(null), []);
  const many = Array.from({ length: 60 }, (_, i) => `function handler${i}() {}`).join('\n');
  assert.equal(extractCodeSymbols(many).length, 40);
});

test('summarizeTurnOneLine labels the role and strips artifact markers', () => {
  assert.equal(
    summarizeTurnOneLine('user', 'Ship the new layout [Artifact: index.html]'),
    'User: Ship the new layout'
  );
  assert.equal(summarizeTurnOneLine('assistant', 'Done.'), 'AI: Done.');
});

test('summarizeTurnOneLine truncates long text and appends extras', () => {
  const long = 'x'.repeat(200);
  const line = summarizeTurnOneLine('assistant', long, {
    artifactFilenames: ['report.pdf'],
    toolNames: ['search'],
    status: 'interrupted'
  });
  assert.ok(line.startsWith(`AI: ${'x'.repeat(157)}...`));
  assert.ok(line.endsWith('(files: report.pdf | tools: search | INTERRUPTED BY LIMIT)'));
});

test('summarizeTurnOneLine uses placeholders for empty turns', () => {
  assert.equal(summarizeTurnOneLine('user', ''), 'User: [attachment/action]');
  assert.equal(summarizeTurnOneLine('assistant', ''), 'AI: [generated output]');
});

test('isAssetExplicitlyReferenced matches the filename or its base name', () => {
  const asset = { filename: 'quarterly-report.pdf', mimeType: 'application/pdf' };
  assert.equal(isAssetExplicitlyReferenced(asset, 'Summarize quarterly-report.pdf please'), true);
  assert.equal(isAssetExplicitlyReferenced(asset, 'What does the quarterly-report say?'), true);
  assert.equal(isAssetExplicitlyReferenced(asset, 'Write a poem about autumn'), false);
  assert.equal(isAssetExplicitlyReferenced(null, 'quarterly-report.pdf'), false);
  assert.equal(isAssetExplicitlyReferenced(asset, ''), false);
});

test('isAssetExplicitlyReferenced resolves back-references by asset kind', () => {
  const image = { filename: 'mockup.png', mimeType: 'image/png' };
  const sheet = { filename: 'budget.csv', mimeType: 'text/csv' };
  assert.equal(isAssetExplicitlyReferenced(image, 'Rebuild the uploaded screenshot'), true);
  assert.equal(isAssetExplicitlyReferenced(sheet, 'Rebuild the uploaded screenshot'), false);
  assert.equal(isAssetExplicitlyReferenced(sheet, 'Total the attached spreadsheet'), true);
});

test('isImageAsset checks mime type and extension', () => {
  assert.equal(isImageAsset({ filename: 'photo.bin', mimeType: 'image/png' }), true);
  assert.equal(isImageAsset({ filename: 'photo.JPG', mimeType: '' }), true);
  assert.equal(isImageAsset({ filename: 'notes.txt', mimeType: 'text/plain' }), false);
  assert.equal(isImageAsset(null), false);
  assert.equal(isImageAsset({}), false);
});

test('hasImplicitModificationIntent detects edit-style follow-ups', () => {
  assert.equal(hasImplicitModificationIntent('Please update it and merge the changes'), true);
  assert.equal(hasImplicitModificationIntent('Put the logo back in'), true);
  assert.equal(hasImplicitModificationIntent('What is the capital of France?'), false);
  assert.equal(hasImplicitModificationIntent(''), false);
});

test('isBinaryDocumentFilename matches office and ebook formats only', () => {
  for (const name of ['report.docx', 'budget.XLSX', 'slides.pptx', 'paper.pdf', 'book.epub']) {
    assert.equal(isBinaryDocumentFilename(name), true, name);
  }
  for (const name of ['notes.txt', 'index.html', 'archive.zip', 'pdf-notes.md']) {
    assert.equal(isBinaryDocumentFilename(name), false, name);
  }
  assert.equal(isBinaryDocumentFilename(''), false);
});

test('assistantReportsMissingFiles detects missing-attachment replies', () => {
  assert.equal(assistantReportsMissingFiles('No files were uploaded with your message.'), true);
  assert.equal(assistantReportsMissingFiles("I can't see the attached document."), true);
  assert.equal(assistantReportsMissingFiles('Please re-attach your file so I can read it.'), true);
  assert.equal(assistantReportsMissingFiles('Here is the summary of your document.'), false);
  assert.equal(assistantReportsMissingFiles(''), false);
});

test('findReferencedArtifactKeys matches filenames and import bases', () => {
  const artifact = {
    key: 'main',
    filename: 'index.html',
    content: '<script src="helpers.js"></script><link href="styles.css">'
  };
  const candidates = [
    artifact,
    { key: 'helpers', filename: 'helpers.js' },
    { key: 'styles', filename: 'styles.css' },
    { key: 'unused', filename: 'unused.js' }
  ];
  assert.deepEqual(findReferencedArtifactKeys(artifact, candidates), ['helpers', 'styles']);
});

test('findReferencedArtifactKeys handles missing content and candidates', () => {
  assert.deepEqual(findReferencedArtifactKeys(null, []), []);
  assert.deepEqual(findReferencedArtifactKeys({ key: 'a', content: '' }, []), []);
  assert.deepEqual(findReferencedArtifactKeys({ key: 'a', content: 'hello' }), []);
});
