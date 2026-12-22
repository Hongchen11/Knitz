'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { readJsonFileSafely, keepDamagedFile } = require('../src/safe-json');

function tempStateFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'knitz-safe-json-'));
  return { dir, file: path.join(dir, 'state.json') };
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

test('readJsonFileSafely returns parsed data for a valid JSON file', () => {
  const { dir, file } = tempStateFile();
  fs.writeFileSync(file, JSON.stringify({ accounts: [{ id: 'acct_1' }], version: 2 }));

  assert.deepEqual(readJsonFileSafely(file), {
    data: { accounts: [{ id: 'acct_1' }], version: 2 }
  });
  cleanup(dir);
});

test('readJsonFileSafely returns null data when main and tmp files are missing', () => {
  const { dir, file } = tempStateFile();

  assert.deepEqual(readJsonFileSafely(file), { data: null });
  cleanup(dir);
});

test('readJsonFileSafely recovers from a valid tmp file when the main file is missing', () => {
  const { dir, file } = tempStateFile();
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ recovered: true }));

  assert.deepEqual(readJsonFileSafely(file), {
    data: { recovered: true },
    recoveredFromTmp: true
  });
  cleanup(dir);
});

test('readJsonFileSafely keeps a corrupt main file and falls back to a valid tmp file', () => {
  const { dir, file } = tempStateFile();
  fs.writeFileSync(file, '{not json');
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ recovered: 'from-tmp' }));

  const result = readJsonFileSafely(file);

  assert.deepEqual(result.data, { recovered: 'from-tmp' });
  assert.equal(result.recoveredFromTmp, true);
  assert.match(result.backupPath, /\.corrupt-\d+$/);
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.readFileSync(result.backupPath, 'utf8'), '{not json');
  cleanup(dir);
});

test('readJsonFileSafely returns null data when both main and tmp files are corrupt', () => {
  const { dir, file } = tempStateFile();
  fs.writeFileSync(file, 'not json at all');
  fs.writeFileSync(`${file}.tmp`, '{also broken');

  const result = readJsonFileSafely(file);

  assert.equal(result.data, null);
  assert.equal(result.recoveredFromTmp, undefined);
  assert.match(result.backupPath, /\.corrupt-\d+$/);
  assert.equal(fs.readFileSync(result.backupPath, 'utf8'), 'not json at all');
  cleanup(dir);
});

test('readJsonFileSafely treats a non-object JSON main file as damaged', () => {
  const { dir, file } = tempStateFile();
  fs.writeFileSync(file, '42');

  const result = readJsonFileSafely(file);

  assert.equal(result.data, null);
  assert.match(result.backupPath, /\.corrupt-\d+$/);
  assert.equal(fs.readFileSync(result.backupPath, 'utf8'), '42');
  cleanup(dir);
});

test('keepDamagedFile moves an existing file aside and returns the backup path', () => {
  const { dir, file } = tempStateFile();
  fs.writeFileSync(file, JSON.stringify({ unusable: true }));

  const backupPath = keepDamagedFile(file);

  assert.match(backupPath, /\.corrupt-\d+$/);
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.readFileSync(backupPath, 'utf8'), JSON.stringify({ unusable: true }));
  cleanup(dir);
});

test('keepDamagedFile returns null when the file does not exist', () => {
  const { dir, file } = tempStateFile();

  assert.equal(keepDamagedFile(file), null);
  cleanup(dir);
});
