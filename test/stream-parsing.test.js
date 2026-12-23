'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  inferLanguageFromFilename,
  inferMimeTypeFromFilename,
  extractPartialToolJsonFields,
  isFileInputAcceptCompatible,
} = require('../src/stream-parsing');

test('inferLanguageFromFilename maps known extensions to language names', () => {
  assert.equal(inferLanguageFromFilename('app.py'), 'python');
  assert.equal(inferLanguageFromFilename('script.JS'), 'javascript');
  assert.equal(inferLanguageFromFilename('component.tsx'), 'tsx');
  assert.equal(inferLanguageFromFilename('data.yml'), 'yaml');
  assert.equal(inferLanguageFromFilename('notes.md'), 'markdown');
  assert.equal(inferLanguageFromFilename('main.rs'), 'rust');
});

test('inferLanguageFromFilename returns the extension itself when unmapped', () => {
  assert.equal(inferLanguageFromFilename('style.css'), 'css');
  assert.equal(inferLanguageFromFilename('archive.tar.gz'), 'gz');
});

test('inferLanguageFromFilename handles paths and missing extensions', () => {
  assert.equal(inferLanguageFromFilename('/home/user/project/app.py'), 'python');
  assert.equal(inferLanguageFromFilename('C:\\project\\main.rs'), 'rust');
  assert.equal(inferLanguageFromFilename('README'), 'txt');
  assert.equal(inferLanguageFromFilename('.gitignore'), 'txt');
  assert.equal(inferLanguageFromFilename(''), 'txt');
  assert.equal(inferLanguageFromFilename(null), 'txt');
  assert.equal(inferLanguageFromFilename('README', 'markdown'), 'markdown');
});

test('inferMimeTypeFromFilename maps known extensions case-insensitively', () => {
  assert.equal(inferMimeTypeFromFilename('report.PDF'), 'application/pdf');
  assert.equal(inferMimeTypeFromFilename('photo.jpeg'), 'image/jpeg');
  assert.equal(inferMimeTypeFromFilename('notes.md'), 'text/markdown');
  assert.equal(inferMimeTypeFromFilename('/tmp/data.csv'), 'text/csv');
  assert.equal(
    inferMimeTypeFromFilename('sheet.xlsx'),
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
});

test('inferMimeTypeFromFilename falls back for unknown or missing extensions', () => {
  assert.equal(inferMimeTypeFromFilename('archive.xyz'), 'application/octet-stream');
  assert.equal(inferMimeTypeFromFilename('README'), 'application/octet-stream');
  assert.equal(inferMimeTypeFromFilename('.hidden'), 'application/octet-stream');
  assert.equal(inferMimeTypeFromFilename(''), 'application/octet-stream');
  assert.equal(inferMimeTypeFromFilename('archive.xyz', ''), '');
});

test('extractPartialToolJsonFields parses a complete tool payload', () => {
  const raw = JSON.stringify({
    path: 'src/app.py',
    language: 'python',
    code: 'print("hello")',
  });
  assert.deepEqual(extractPartialToolJsonFields(raw), {
    toolName: 'script',
    title: 'src/app.py',
    language: 'python',
    inputScript: 'print("hello")',
    isTruncatedJson: false,
  });
});

test('extractPartialToolJsonFields accepts alternate field names', () => {
  const raw = JSON.stringify({
    file_path: 'index.html',
    type: 'text/html',
    content: '<h1>Hi</h1>',
  });
  const result = extractPartialToolJsonFields(raw, 'artifact');
  assert.equal(result.toolName, 'artifact');
  assert.equal(result.title, 'index.html');
  assert.equal(result.language, 'html');
  assert.equal(result.inputScript, '<h1>Hi</h1>');
  assert.equal(result.isTruncatedJson, false);
});

test('extractPartialToolJsonFields uses a long command as the script', () => {
  const raw = JSON.stringify({ command: 'npm run build -- --watch' });
  const result = extractPartialToolJsonFields(raw, 'bash');
  assert.equal(result.inputScript, 'npm run build -- --watch');
  assert.equal(result.language, 'bash');
  assert.equal(result.isTruncatedJson, false);
});

test('extractPartialToolJsonFields ignores a short command as the script', () => {
  const raw = JSON.stringify({ command: 'ls -la' });
  assert.equal(extractPartialToolJsonFields(raw, 'bash').inputScript, '');
});

test('extractPartialToolJsonFields recovers fields from truncated JSON', () => {
  const raw = '{"path":"notes.md","language":"markdown","code":"# Title\\nline two';
  assert.deepEqual(extractPartialToolJsonFields(raw), {
    toolName: 'script',
    title: 'notes.md',
    language: 'markdown',
    inputScript: '# Title\nline two',
    isTruncatedJson: true,
  });
});

test('extractPartialToolJsonFields unescapes strings in truncated JSON', () => {
  const raw = '{"code":"caf\\u00e9 \\"hi\\"\\ttab';
  const result = extractPartialToolJsonFields(raw);
  assert.equal(result.inputScript, 'café "hi"\ttab');
  assert.equal(result.isTruncatedJson, true);
});

test('extractPartialToolJsonFields recovers a truncated bash command', () => {
  const raw = '{"command":"ls -la /tmp';
  const result = extractPartialToolJsonFields(raw, 'bash');
  assert.equal(result.inputScript, 'ls -la /tmp');
  assert.equal(result.language, 'bash');
  assert.equal(result.isTruncatedJson, true);
});

test('extractPartialToolJsonFields handles empty and non-JSON input', () => {
  assert.equal(extractPartialToolJsonFields(''), null);
  assert.equal(extractPartialToolJsonFields('   '), null);
  const result = extractPartialToolJsonFields('just some text');
  assert.equal(result.title, '');
  assert.equal(result.inputScript, 'just some text');
  assert.equal(result.isTruncatedJson, true);
});

test('isFileInputAcceptCompatible accepts everything when accept is empty or wildcard', () => {
  const files = [{ name: 'a.pdf', type: 'application/pdf' }];
  assert.equal(isFileInputAcceptCompatible('', files), true);
  assert.equal(isFileInputAcceptCompatible(null, files), true);
  assert.equal(isFileInputAcceptCompatible('*/*', files), true);
  assert.equal(isFileInputAcceptCompatible('image/*', []), true);
  assert.equal(isFileInputAcceptCompatible('image/*'), true);
});

test('isFileInputAcceptCompatible matches extension tokens', () => {
  assert.equal(isFileInputAcceptCompatible('.png', [{ name: 'a.PNG' }]), true);
  assert.equal(isFileInputAcceptCompatible('.png', [{ name: 'a.jpg' }]), false);
  assert.equal(
    isFileInputAcceptCompatible('.png, .jpg', [{ name: 'a.jpg' }, { name: 'b.png' }]),
    true,
  );
});

test('isFileInputAcceptCompatible matches MIME wildcards and exact types', () => {
  assert.equal(
    isFileInputAcceptCompatible('image/*', [{ name: 'a.png', type: 'image/png' }]),
    true,
  );
  assert.equal(
    isFileInputAcceptCompatible('image/*', [{ name: 'a.pdf', type: 'application/pdf' }]),
    false,
  );
  assert.equal(
    isFileInputAcceptCompatible('application/pdf', [
      { name: 'a.pdf', mimeType: 'application/pdf' },
    ]),
    true,
  );
});

test('isFileInputAcceptCompatible infers MIME type when the browser leaves it generic', () => {
  assert.equal(
    isFileInputAcceptCompatible('application/pdf', [
      { name: 'a.pdf', type: 'application/octet-stream' },
    ]),
    true,
  );
  assert.equal(
    isFileInputAcceptCompatible('image/*', [{ name: 'a.png', type: '' }]),
    true,
  );
});

test('isFileInputAcceptCompatible requires every file to match', () => {
  assert.equal(
    isFileInputAcceptCompatible('image/*', [
      { name: 'a.png', type: 'image/png' },
      { name: 'b.pdf', type: 'application/pdf' },
    ]),
    false,
  );
});
