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

const TARGET = { targetProviderId: 'gemini', targetAccountId: 'a2', userPrompt: 'Continue' };

test('no context, or an empty revision 0 context, needs no handoff', () => {
  for (const ctx of [null, context({ revision: 0, turns: [] })]) {
    const result = compileSmartHandoff({ context: ctx, ...TARGET });
    assert.strictEqual(result.needed, false);
    assert.strictEqual(result.combined, TARGET.userPrompt);
  }
});

test('a target view already synced to the current revision needs no handoff', () => {
  const result = compileSmartHandoff({
    context: context({ syncedViews: { 'gemini::a2': 3 } }),
    ...TARGET
  });
  assert.strictEqual(result.needed, false);
  assert.strictEqual(result.combined, TARGET.userPrompt);
});

test('a target view synced to an older revision gets a delta', () => {
  const result = compileSmartHandoff({
    context: context({ syncedViews: { 'gemini::a2': 1 } }),
    ...TARGET
  });
  assert.strictEqual(result.needed, true);
  assert.strictEqual(result.isDelta, true);
  assert.strictEqual(result.fromRevision, 1);
  assert.strictEqual(result.toRevision, 3);
  assert.ok(result.handoff.includes('Context Update'));
  assert.ok(result.handoff.includes('Revisions 2..3'));
});

test('ignoreViewSync forces a full handoff even when synced', () => {
  const result = compileSmartHandoff({
    context: context({ syncedViews: { 'gemini::a2': 3 } }),
    ...TARGET,
    ignoreViewSync: true
  });
  assert.strictEqual(result.needed, true);
  assert.strictEqual(result.isDelta, false);
});

test('isolateMemory adds the memory policy to the handoff and the combined prompt', () => {
  const result = compileSmartHandoff({ context: context(), ...TARGET, isolateMemory: true });
  assert.strictEqual(result.needed, true);
  assert.ok(result.handoff.includes('Memory Policy'));
  assert.ok(result.combined.includes('Use ONLY the Knitz shared context'));
});

test('resumeInterrupted forces a full handoff carrying the interrupted state', () => {
  const result = compileSmartHandoff({
    context: context({
      syncedViews: { 'gemini::a2': 3 },
      lastInterruptedTurn: {
        revision: 3,
        providerId: 'claude',
        accountId: 'a1',
        userPrompt: 'Finish the demo',
        partialText: 'Half way there',
        partialToolCalls: []
      }
    }),
    ...TARGET,
    userPrompt: '',
    resumeInterrupted: true
  });
  assert.strictEqual(result.needed, true);
  assert.strictEqual(result.isDelta, false);
  assert.ok(result.handoff.includes('INTERRUPTED STATE'));
  assert.ok(result.handoff.includes('Finish the demo'));
  assert.ok(result.combined.includes('Continue and complete the interrupted task above.'));
});

test('pinned and auto constraints are de-duplicated and capped at 8', () => {
  const pinned = Array.from({ length: 10 }, (_, i) => `Constraint ${i + 1}`);
  const result = compileSmartHandoff({
    context: context({
      pinnedConstraints: [...pinned, 'Constraint 1'],
      autoConstraints: ['Constraint 2', 'Constraint 11']
    }),
    ...TARGET
  });
  const occurrences = result.handoff.split('- Constraint 1\n').length - 1;
  assert.strictEqual(occurrences, 1);
  assert.ok(result.handoff.includes('- Constraint 8'));
  assert.ok(!result.handoff.includes('- Constraint 9'));
  assert.ok(!result.handoff.includes('- Constraint 11'));
});
