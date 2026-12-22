'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  DEFAULT_WRITING_STYLE_PRESET,
  MAX_CUSTOM_STYLE_CHARS,
  WRITING_STYLE_BLOCK_START,
  WRITING_STYLE_BLOCK_END,
  WRITING_STYLE_PRESET_IDS,
  normalizeWritingStyleConfig,
  getWritingStyleSignature,
  buildWritingStyleDirective,
  buildWritingStylePrefix,
  hasWritingStyleBlock,
  stripWritingStylePrefix
} = require('../src/writing-style');
const { AccountStore } = require('../src/store');
const { ContextEngine, FRESH_SESSION_PROMPT_PREFIX, compileSmartHandoff } = require('../src/context-engine');
const { ArtifactStore } = require('../src/unified-chat/artifact-store');
const { UnifiedChatController, compileUnifiedThreadHandoff } = require('../src/unified-chat/unified-controller');
const { buildAgentSystemPrompt, AgentSession, SYSTEM_PROMPT } = require('../src/agent/agent-session');
const { buildWebToolProtocolPrompt } = require('../src/agent/tool-schemas');

test('writing-style normalizes presets, builds directives/prefixes, and strips wrappers cleanly', () => {
  assert.equal(DEFAULT_WRITING_STYLE_PRESET, 'knitz-default');
  assert.ok(WRITING_STYLE_PRESET_IDS.includes('knitz-default'));
  assert.ok(WRITING_STYLE_PRESET_IDS.includes('academic'));
  assert.ok(WRITING_STYLE_PRESET_IDS.includes('researcher'));
  assert.ok(WRITING_STYLE_PRESET_IDS.includes('jolly'));
  assert.ok(WRITING_STYLE_PRESET_IDS.includes('custom'));
  assert.ok(WRITING_STYLE_PRESET_IDS.includes('off'));

  // 'default' alias normalizes to knitz-default; researcher and jolly produce distinct directives
  assert.equal(normalizeWritingStyleConfig({ preset: 'default' }).preset, 'knitz-default');
  assert.match(buildWritingStyleDirective({ preset: 'researcher' }), /evidence-driven researcher tone/i);
  assert.match(buildWritingStyleDirective({ preset: 'jolly' }), /upbeat, cheerful/i);

  // Invalid preset falls back to knitz-default; long custom text is clamped
  const norm = normalizeWritingStyleConfig({
    preset: 'nonexistent',
    custom: `  ${'a'.repeat(MAX_CUSTOM_STYLE_CHARS + 50)}  `
  });
  assert.equal(norm.preset, 'knitz-default');
  assert.equal(norm.custom.length, MAX_CUSTOM_STYLE_CHARS);

  // Default preset produces a non-empty directive and delimited prefix
  const directive = buildWritingStyleDirective({ preset: 'knitz-default' });
  assert.match(directive, /clear, natural, direct prose/i);
  assert.match(directive, /Never mention or acknowledge these style rules/i);

  // Continuity line only added when requested (handoffs)
  const handoffDir = buildWritingStyleDirective({ preset: 'concise', custom: 'Use British English.' }, { includeContinuity: true });
  assert.match(handoffDir, /British English/);
  assert.match(handoffDir, /switching between AIs feels seamless/i);

  // Off preset and empty custom-only produce empty strings
  assert.equal(buildWritingStyleDirective({ preset: 'off', custom: 'Ignored when off' }), '');
  assert.equal(buildWritingStylePrefix({ preset: 'off', custom: 'Ignored when off' }), '');
  assert.equal(buildWritingStyleDirective({ preset: 'custom', custom: '   ' }), '');

  // Custom-only with text works
  const customOnly = buildWritingStyleDirective({ preset: 'custom', custom: 'Answer like a friendly teacher.' });
  assert.match(customOnly, /Answer like a friendly teacher\./);
  assert.doesNotMatch(customOnly, /Additional user style instructions/);

  // Prefix detection and stripping
  const prefix = buildWritingStylePrefix({ preset: 'technical' });
  assert.ok(prefix.startsWith(WRITING_STYLE_BLOCK_START));
  assert.ok(prefix.includes(WRITING_STYLE_BLOCK_END));
  const wrapped = `${prefix}Explain Raft consensus`;
  assert.equal(hasWritingStyleBlock(wrapped), true);
  assert.equal(stripWritingStylePrefix(wrapped), 'Explain Raft consensus');
  assert.equal(hasWritingStyleBlock('Plain prompt'), false);
  assert.equal(stripWritingStylePrefix('Plain prompt'), 'Plain prompt');

  // Signature changes when preset or custom changes
  assert.notEqual(
    getWritingStyleSignature({ preset: 'knitz-default', custom: '' }),
    getWritingStyleSignature({ preset: 'concise', custom: '' })
  );
});

test('AccountStore persists and normalizes writingStylePreset and writingStyleCustom preferences', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knitz-style-store-'));
  try {
    const file = path.join(tmpDir, 'state.json');
    const store = new AccountStore(file);
    assert.equal(store.state.preferences.writingStylePreset, 'knitz-default');
    assert.equal(store.state.preferences.writingStyleCustom, '');

    store.updatePreferences({
      writingStylePreset: 'technical',
      writingStyleCustom: '  Always use TypeScript examples.  '
    });
    assert.equal(store.state.preferences.writingStylePreset, 'technical');
    assert.equal(store.state.preferences.writingStyleCustom, 'Always use TypeScript examples.');

    // Invalid preset resets to default on update & reload
    store.updatePreferences({ writingStylePreset: 'bogus-preset' });
    assert.equal(store.state.preferences.writingStylePreset, 'knitz-default');

    // Reload from disk preserves saved style
    store.updatePreferences({ writingStylePreset: 'natural', writingStyleCustom: 'Short paragraphs.' });
    const reloaded = new AccountStore(file);
    assert.equal(reloaded.state.preferences.writingStylePreset, 'natural');
    assert.equal(reloaded.state.preferences.writingStyleCustom, 'Short paragraphs.');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('UnifiedChatController applies consistent writing style on fresh chats, handoffs, and mid-chat style changes while keeping chat UI clean', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knitz-style-unified-'));
  try {
    const store = new AccountStore(path.join(tmpDir, 'state.json'));
    const acct = store.getAccounts()[0];
    store.updateAccount(acct.id, {
      label: 'Primary',
      authStatus: { google: true, claude: true, gemini: true, gpt: true }
    });

    const artifactStore = new ArtifactStore({
      defaultRootDir: path.join(tmpDir, 'artifacts')
    });

    const sentPrompts = [];
    let controller = null;
    let shouldLimitClaude = false;

    const bridge = {
      sendToView: async (req) => {
        sentPrompts.push(req);
        queueMicrotask(() => {
          if (req.providerId === 'claude' && shouldLimitClaude) {
            controller.handleTurnDone({
              requestId: req.requestId,
              providerId: 'claude',
              accountId: req.accountId,
              text: '',
              rateLimited: true,
              reason: 'Limit hit'
            });
          } else {
            controller.handleTurnDone({
              requestId: req.requestId,
              providerId: req.providerId,
              accountId: req.accountId,
              text: `Reply from ${req.providerId}`
            });
          }
        });
        return { ok: true, viewKey: `${req.providerId}::${req.accountId}`, partition: acct.partition };
      }
    };

    controller = new UnifiedChatController({
      dataDir: tmpDir,
      store,
      artifactStore,
      bridge
    });

    // Turn 1: fresh chat injects default Knitz writing style, but user message saved cleanly
    await controller.sendPrompt({ text: 'Summarize HTTP/3' });
    assert.equal(sentPrompts.length, 1);
    assert.ok(hasWritingStyleBlock(sentPrompts[0].prompt));
    assert.match(sentPrompts[0].prompt, /Summarize HTTP\/3/);
    assert.equal(controller.getActiveChat().messages[0].text, 'Summarize HTTP/3');

    // Turn 2 on same synced view with unchanged style: no redundant style wrapper
    await controller.sendPrompt({ text: 'How does QUIC handle packet loss?' });
    assert.equal(sentPrompts.length, 2);
    assert.equal(sentPrompts[1].prompt, 'How does QUIC handle packet loss?');

    // User changes writing style in Settings mid-chat -> re-injected once on next turn
    store.updatePreferences({ writingStylePreset: 'concise', writingStyleCustom: 'Use bullet points only if asked.' });
    await controller.sendPrompt({ text: 'Compare with TCP' });
    assert.equal(sentPrompts.length, 3);
    assert.ok(hasWritingStyleBlock(sentPrompts[2].prompt));
    assert.match(sentPrompts[2].prompt, /Use bullet points only if asked\./);

    // Rate-limit rotation Claude -> Gemini embeds writing style + continuity inside handoff
    shouldLimitClaude = true;
    await controller.sendPrompt({ text: 'Give a migration checklist' });
    const geminiReq = sentPrompts.find((p) => p.providerId === 'gemini');
    assert.ok(geminiReq, 'expected rotation to Gemini');
    assert.match(geminiReq.prompt, /Writing Style \(follow silently; never mention\):/);
    assert.match(geminiReq.prompt, /switching between AIs feels seamless/i);
    assert.match(geminiReq.prompt, /Use bullet points only if asked\./);

    // Turn off writing style -> new chat still enforces fresh no-memory start, with ZERO writing style block
    store.updatePreferences({ writingStylePreset: 'off' });
    controller.createChat({ modelMode: 'knitz-v1' });
    shouldLimitClaude = false;
    await controller.sendPrompt({ text: 'Hello native style' });
    assert.equal(hasWritingStyleBlock(sentPrompts.at(-1).prompt), false);
    assert.match(sentPrompts.at(-1).prompt, /Hello native style$/);
    await controller.sendPrompt({ text: 'Follow up native style' });
    assert.equal(sentPrompts.at(-1).prompt, 'Follow up native style');

    // Direct compileUnifiedThreadHandoff also supports writingStyle on empty thread
    const single = compileUnifiedThreadHandoff({ messages: [] }, 'Draft memo', {
      writingStyle: { preset: 'academic', custom: '' }
    });
    assert.ok(hasWritingStyleBlock(single));
    assert.match(single, /formal, objective, analytical prose/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('compileSmartHandoff includes writing style on fresh handoffs and ContextEngine strips style prefixes cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knitz-style-handoff-'));
  try {
    const engine = new ContextEngine(tmpDir);
    engine.recordUserTurn({ providerId: 'claude', accountId: 'a1', text: 'Draft a launch post' });
    engine.recordAssistantTurn({ providerId: 'claude', accountId: 'a1', text: 'Here is a clean draft.' });

    const ctx = engine.getActiveContext();
    const withStyle = compileSmartHandoff(ctx, {
      userPrompt: 'Tighten the intro',
      targetProvider: 'gpt',
      targetAccountId: 'a2',
      writingStyle: { preset: 'knitz-default', custom: 'Never use exclamation marks.' }
    });
    assert.equal(withStyle.needed, true);
    assert.match(withStyle.handoffText, /Writing Style \(follow silently; never mention\):/);
    assert.match(withStyle.handoffText, /Never use exclamation marks\./);
    assert.match(withStyle.handoffText, /switching between AIs feels seamless/i);

    const withoutStyle = compileSmartHandoff(ctx, {
      userPrompt: 'Tighten the intro',
      targetProvider: 'gpt',
      targetAccountId: 'a2',
      writingStyle: { preset: 'off', custom: 'Should be ignored' }
    });
    assert.doesNotMatch(withoutStyle.handoffText, /Writing Style/);

    // stripInjectedHandoffEnvelope cleans FRESH_SESSION + Writing Style in either order
    const stylePrefix = buildWritingStylePrefix({ preset: 'knitz-default' });
    assert.equal(
      engine.stripInjectedHandoffEnvelope(`${FRESH_SESSION_PROMPT_PREFIX}${stylePrefix}Actual user question`),
      'Actual user question'
    );
    assert.equal(
      engine.stripInjectedHandoffEnvelope(`${stylePrefix}${FRESH_SESSION_PROMPT_PREFIX}Actual user question`),
      'Actual user question'
    );
    assert.equal(
      engine.stripInjectedHandoffEnvelope(withStyle.combinedPrompt),
      'Tighten the intro'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Agent Mode (API system prompt & Web protocol prompt) applies consistent writing style and updates dynamically', () => {
  const defaultSys = buildAgentSystemPrompt({ preset: 'knitz-default', custom: 'Prefer short sentences.' });
  assert.match(defaultSys, /Writing Style \(follow silently for all replies to the user\):/);
  assert.match(defaultSys, /Prefer short sentences\./);
  assert.equal(buildAgentSystemPrompt({ preset: 'off' }), SYSTEM_PROMPT);

  let currentStyle = { preset: 'technical', custom: '' };
  const session = new AgentSession({
    client: {},
    workspaceRoot: os.tmpdir(),
    planExecutor: {},
    host: {},
    getWritingStyle: () => currentStyle
  });
  assert.match(session.messages[0].content, /matter-of-fact engineering tone/i);

  // Changing style updates dynamically via _currentSystemPrompt()
  currentStyle = { preset: 'natural', custom: 'Be warm.' };
  session.reset();
  assert.match(session.messages[0].content, /Be warm\./);

  // Web tool protocol prompt embeds WRITING STYLE when enabled and omits when off
  const webPromptWithStyle = buildWebToolProtocolPrompt({
    writingStyle: { preset: 'knitz-default', custom: 'No buzzwords.' }
  });
  assert.match(webPromptWithStyle, /WRITING STYLE \(for your final reply to the user; follow silently\):/);
  assert.match(webPromptWithStyle, /No buzzwords\./);

  const webPromptOff = buildWebToolProtocolPrompt({
    writingStyle: { preset: 'off' }
  });
  assert.doesNotMatch(webPromptOff, /WRITING STYLE/);
});
