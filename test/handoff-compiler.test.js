'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { compileSmartHandoff } = require('../src/handoff/compiler');

function context(overrides = {}) {
  return {
    type: 'project',
    name: 'Demo',
    objective: 'Build the demo',
    revision: 3,
    turns: [
      { role: 'user', providerId: 'claude', accountId: 'a1', revision: 1, text: 'Build the demo', rawSummary: 'User: Build the demo' },
      { role: 'assistant', providerId: 'claude', accountId: 'a1', revision: 2, text: 'Built the first part' }
    ],
    artifacts: {},
    assets: [],
    toolCalls: [],
    syncedViews: {},
    pinnedConstraints: [],
    autoConstraints: [],
    ...overrides
  };
}

function artifact(overrides = {}) {
  return {
    key: 'alpha.js',
    filename: 'alpha.js',
    language: 'javascript',
    version: 1,
    lineCount: 1,
    content: 'const alpha = 1;',
    revision: 3,
    updatedAt: 1000,
    symbols: [],
    origin: 'assistant',
    status: 'active',
    providerId: 'claude',
    accountId: 'a1',
    ...overrides
  };
}

const TARGET = { targetProvider: 'gemini', targetAccountId: 'a2', userPrompt: 'Continue' };

test('no context, or an empty revision 0 context, needs no handoff', () => {
  for (const ctx of [null, context({ revision: 0, turns: [], name: '', objective: '' })]) {
    const result = compileSmartHandoff(ctx, TARGET);
    assert.strictEqual(result.needed, false);
    assert.strictEqual(result.combinedPrompt, TARGET.userPrompt);
  }
});

test('a revision 0 project seed still needs a handoff', () => {
  const result = compileSmartHandoff(context({ revision: 0, turns: [] }), TARGET);
  assert.strictEqual(result.needed, true);
  assert.ok(result.handoffText.includes('Build the demo'));
});

test('a target view already synced to the current revision needs no handoff', () => {
  const result = compileSmartHandoff(context({ syncedViews: { 'gemini::a2': 3 } }), TARGET);
  assert.strictEqual(result.needed, false);
  assert.strictEqual(result.combinedPrompt, TARGET.userPrompt);
});

test('a target view synced to an older revision gets a delta', () => {
  const result = compileSmartHandoff(context({ syncedViews: { 'gemini::a2': 1 } }), TARGET);
  assert.strictEqual(result.needed, true);
  assert.strictEqual(result.isDelta, true);
  assert.strictEqual(result.fromRevision, 1);
  assert.strictEqual(result.toRevision, 3);
  assert.ok(result.handoffText.includes('Context Update'));
  assert.ok(result.handoffText.includes('Revisions 2..3'));
});

test('ignoreViewSync forces a full handoff even when synced', () => {
  const result = compileSmartHandoff(
    context({ syncedViews: { 'gemini::a2': 3 } }),
    { ...TARGET, ignoreViewSync: true }
  );
  assert.strictEqual(result.needed, true);
  assert.strictEqual(result.isDelta, false);
});

test('isolateMemory adds the memory policy to handoff and combined prompt', () => {
  const result = compileSmartHandoff(context(), { ...TARGET, userPrompt: '', isolateMemory: true });
  assert.ok(result.handoffText.includes('Memory Policy'));
  assert.ok(result.combinedPrompt.includes('Continue seamlessly from ONLY the shared Knitz context'));
});

test('resumeInterrupted overrides a synced view and includes the interrupted state', () => {
  const result = compileSmartHandoff(
    context({
      syncedViews: { 'gemini::a2': 3 },
      lastInterruptedTurn: {
        revision: 3,
        providerId: 'claude',
        userPrompt: 'Finish the script',
        partialText: 'Partial output',
        partialToolCalls: [
          { id: 'tc1', toolName: 'python', title: 'calc', language: 'python', inputScript: 'print(1)', output: '1' }
        ]
      }
    }),
    { ...TARGET, userPrompt: '', resumeInterrupted: true }
  );
  assert.strictEqual(result.needed, true);
  assert.strictEqual(result.isDelta, false);
  assert.strictEqual(result.stats.hasInterruptedState, true);
  assert.ok(result.handoffText.includes('INTERRUPTED STATE'));
  assert.ok(result.handoffText.includes('Finish the script'));
  assert.ok(result.handoffText.includes('print(1)'));
  assert.ok(result.combinedPrompt.includes('Continue and complete'));
});

test('pinned and auto constraints are de-duplicated and capped at eight', () => {
  const pinned = Array.from({ length: 10 }, (_, i) => `Constraint ${i + 1}`);
  const result = compileSmartHandoff(
    context({ pinnedConstraints: [...pinned, 'Constraint 1'], autoConstraints: ['Constraint 2', 'Constraint 11'] }),
    TARGET
  );
  assert.strictEqual(result.handoffText.split('- Constraint 1\n').length - 1, 1);
  assert.ok(result.handoffText.includes('- Constraint 8'));
  assert.ok(!result.handoffText.includes('Constraint 9'));
  assert.ok(!result.handoffText.includes('Constraint 11'));
});

test('custom handoff text is used verbatim and flagged', () => {
  const result = compileSmartHandoff(context({ customHandoffText: '  My own summary.  ' }), TARGET);
  assert.strictEqual(result.isCustomHandoff, true);
  assert.strictEqual(result.handoffText, 'My own summary.');
  assert.ok(result.combinedPrompt.startsWith('My own summary.'));
  assert.ok(result.combinedPrompt.includes(TARGET.userPrompt));
});

test('a mentioned artifact is inlined and unmentioned old artifacts go to the manifest', () => {
  const artifacts = {
    'alpha.js': artifact(),
    'beta.js': artifact({ key: 'beta.js', filename: 'beta.js', content: 'const betaValue = 2;', revision: 1, updatedAt: 900 }),
    'gamma.js': artifact({ key: 'gamma.js', filename: 'gamma.js', content: 'const gammaValue = 3;', revision: 1, updatedAt: 800 })
  };
  const result = compileSmartHandoff(
    context({ revision: 10, artifacts }),
    { ...TARGET, userPrompt: 'Please update alpha.js' }
  );
  assert.strictEqual(result.stats.includedArtifactCount, 1);
  assert.strictEqual(result.stats.omittedArtifactCount, 2);
  assert.ok(result.handoffText.includes('const alpha = 1;'));
  assert.ok(result.handoffText.includes('Other Project Files'));
  assert.ok(result.handoffText.includes('beta.js'));
  assert.ok(!result.handoffText.includes('const betaValue = 2;'));
  const attachment = result.attachments.find((a) => a.filename === 'alpha.js');
  assert.strictEqual(attachment.alreadyInline, true);
});

test('a large artifact is attached with a head and tail preview', () => {
  const lines = Array.from({ length: 400 }, (_, i) => `line ${i} ${'x'.repeat(20)}`);
  const content = lines.join('\n');
  const result = compileSmartHandoff(
    context({ artifacts: { 'big.js': artifact({ key: 'big.js', filename: 'big.js', content, lineCount: 400 }) } }),
    { ...TARGET, userPrompt: 'Please update big.js' }
  );
  assert.ok(result.handoffText.includes('line 0 '));
  assert.ok(result.handoffText.includes('line 399 '));
  assert.ok(!result.handoffText.includes('line 200 '));
  const attachment = result.attachments.find((a) => a.filename === 'big.js');
  assert.strictEqual(attachment.alreadyInline, false);
  assert.strictEqual(attachment.content, content);
});

test('stats describe the compiled handoff', () => {
  const result = compileSmartHandoff(context(), TARGET);
  assert.strictEqual(result.needed, true);
  assert.strictEqual(result.stats.compiledChars, result.handoffText.length);
  assert.strictEqual(result.stats.estimatedTokens, Math.ceil(result.handoffText.length / 4));
  assert.ok(result.stats.rawChars > 0);
  assert.ok(result.stats.savedPercent >= 0 && result.stats.savedPercent <= 96);
  assert.ok(result.combinedPrompt.endsWith(TARGET.userPrompt));
});
