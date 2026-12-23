'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { AccountStore } = require('../src/store');
const {
  PREVIEW_CSP,
  resolveArtifactFileMeta,
  extractArtifactsFromStream,
  buildSandboxedPreviewHtml,
  ArtifactStore
} = require('../src/unified-chat/artifact-store');
const {
  SUPPORT_EMAIL,
  sanitizeDiagnosticUrlPattern,
  scrubDiagnosticToken,
  buildDomIssueReport,
  buildUserErrorReport
} = require('../src/unified-chat/dom-report');
const { InterruptionWindowManager } = require('../src/unified-chat/interruption-window');
const {
  KNITZ_V1_POOL,
  STANDALONE_PROVIDERS,
  UnifiedChatController
} = require('../src/unified-chat/unified-controller');
const {
  sanitizeDisplayUnicode,
  safeSliceUnicode,
  humanizeToolName,
  normalizeUnifiedToolCalls,
  extractThinkingFlavorLine,
  deriveLiveStatusText
} = require('../src/unified-chat/activity-format');
const {
  FRESH_CHAT_NO_MEMORY_DIRECTIVE,
  compileCompactedChatMemory
} = require('../src/unified-chat/chat-memory');
const {
  isElementToggleActive,
  isLoginRedirectPath,
  getSelectors
} = require('../src/providers/selectors');

test('Knitz-V1 rotates strictly in Claude -> Gemini -> ChatGPT order, excludes 3rd-party models, and bridges standalone models separately', async () => {
  assert.deepEqual(KNITZ_V1_POOL, ['claude', 'gemini', 'gpt']);
  assert.deepEqual(STANDALONE_PROVIDERS, ['deepseek', 'qwen', 'grok']);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knitz-v1-test-'));
  try {
    const store = new AccountStore(path.join(tmpDir, 'state.json'));
    const acct = store.getAccounts()[0];
    // Sign in to ALL 6 providers (including DeepSeek, Qwen, Grok) so we verify 3rd-party exclusion from Knitz-V1
    store.updateAccount(acct.id, {
      label: 'Work',
      authStatus: {
        google: true,
        gemini: true,
        claude: true,
        gpt: true,
        deepseek: true,
        qwen: true,
        grok: true
      }
    });

    const artifactStore = new ArtifactStore({
      defaultRootDir: path.join(tmpDir, 'artifacts'),
      getCustomRootDir: () => store.state.preferences.artifactsDir
    });

    const sentLog = [];
    let controller = null;

    const bridge = {
      sendToView: async (req) => {
        sentLog.push(req);
        queueMicrotask(() => {
          if (req.providerId === 'claude') {
            // Simulate Claude streaming partial output then hitting a message limit -> must auto-rotate to Gemini!
            controller.handleTurnProgress({
              requestId: req.requestId,
              providerId: 'claude',
              accountId: req.accountId,
              text: 'Here is step 1 before cutoff...'
            });
            controller.handleTurnDone({
              requestId: req.requestId,
              providerId: 'claude',
              accountId: req.accountId,
              text: 'Here is step 1 before cutoff...',
              rateLimited: true,
              reason: '5-hour message limit reached'
            });
          } else if (req.providerId === 'gemini') {
            // If first turn rotated here, succeed; on second turn simulate Gemini hitting limit -> rotates to ChatGPT!
            if (sentLog.filter((s) => s.providerId === 'gemini').length === 1) {
              controller.handleTurnDone({
                requestId: req.requestId,
                providerId: 'gemini',
                accountId: req.accountId,
                text: 'Completed seamlessly on Gemini!'
              });
            } else {
              controller.handleTurnDone({
                requestId: req.requestId,
                providerId: 'gemini',
                accountId: req.accountId,
                text: '',
                rateLimited: true,
                reason: 'Gemini usage limit reached'
              });
            }
          } else if (req.providerId === 'gpt') {
            controller.handleTurnDone({
              requestId: req.requestId,
              providerId: 'gpt',
              accountId: req.accountId,
              text: 'Answered on ChatGPT third in order!'
            });
          } else if (req.providerId === 'deepseek') {
            controller.handleTurnDone({
              requestId: req.requestId,
              providerId: 'deepseek',
              accountId: req.accountId,
              text: 'Answered via standalone DeepSeek background bridge!'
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
      appVersion: '1.3.2',
      bridge
    });

    // Turn 1 in Knitz-V1: tries Claude first, hits rate limit, auto-rotates to Gemini with handoff!
    const res1 = await controller.sendPrompt({ text: 'Build a two-step Launch Checklist' });
    assert.equal(res1.ok, true);
    assert.equal(sentLog.length, 2);
    assert.equal(sentLog[0].providerId, 'claude');
    assert.equal(sentLog[1].providerId, 'gemini');
    assert.match(sentLog[1].prompt, /Here is step 1 before cutoff/);
    assert.match(sentLog[1].prompt, /Build a two-step Launch Checklist/);

    const st1 = controller.getState();
    const lastMsg1 = st1.activeChat.messages.at(-1);
    assert.equal(lastMsg1.providerId, 'gemini');
    assert.equal(lastMsg1.handedOffFrom, 'Claude');
    assert.equal(lastMsg1.text, 'Completed seamlessly on Gemini!');

    // Turn 2 in same Knitz-V1 chat: continues on Gemini, hits limit, auto-rotates to ChatGPT (3rd in pool)!
    const res2 = await controller.sendPrompt({ text: 'Now add deployment verification' });
    assert.equal(res2.ok, true);
    assert.equal(sentLog.at(-1).providerId, 'gpt');
    assert.match(sentLog.at(-1).prompt, /Completed seamlessly on Gemini!/);
    const lastMsg2 = controller.getState().activeChat.messages.at(-1);
    assert.equal(lastMsg2.providerId, 'gpt');

    // Mark ChatGPT resting too: Knitz-V1 must report all 3 pool providers out — NEVER fall back to DeepSeek/Qwen/Grok!
    store.markCooldown(acct.id, 'gpt', { durationHours: 2, reason: 'GPT limit' });
    const resExhausted = await controller.sendPrompt({ text: 'Should not leak to DeepSeek' });
    assert.equal(resExhausted.ok, false);
    assert.equal(resExhausted.noReadyAccount, true);
    assert.ok(!sentLog.some((s) => ['deepseek', 'qwen', 'grok'].includes(s.providerId)));

    // Explicitly selecting DeepSeek as a standalone model DOES bridge in background on its own!
    controller.createChat({ modelMode: 'deepseek' });
    controller.setThinkingEnabled(true);
    const resStandalone = await controller.sendPrompt({ text: 'Hello DeepSeek standalone' });
    assert.equal(resStandalone.ok, true);
    assert.equal(sentLog.at(-1).providerId, 'deepseek');
    assert.equal(sentLog.at(-1).thinkingEnabled, true);
    assert.equal(controller.getState().activeChat.messages.at(-1).providerId, 'deepseek');

    // Persistence across controller reload + chat management
    const reloaded = new UnifiedChatController({
      dataDir: tmpDir,
      store,
      artifactStore,
      bridge
    });
    assert.equal(reloaded.getState().chats.length, 2);
    assert.equal(reloaded.getState().thinkingEnabled, true);
    const firstId = reloaded.getState().chats[1].id;
    reloaded.selectChat(firstId);
    assert.equal(reloaded.getState().activeChatId, firstId);
    reloaded.deleteChat(firstId);
    assert.equal(reloaded.getState().chats.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Optimistic artifact drawer opens mid-stream, auto-saves to configurable local folder, jails paths, and enforces strict preview CSP', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knitz-art-test-'));
  try {
    const store = new AccountStore(path.join(tmpDir, 'state.json'));
    const acct = store.getAccounts()[0];
    store.updateAccount(acct.id, { authStatus: { claude: true } });

    const defaultArtDir = path.join(tmpDir, 'default-artifacts');
    const customArtDir = path.join(tmpDir, 'custom-artifacts');
    const artifactStore = new ArtifactStore({
      defaultRootDir: defaultArtDir,
      getCustomRootDir: () => store.state.preferences.artifactsDir
    });

    const previewEvents = [];
    const deltaEvents = [];
    let controller = null;

    const png1x1B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

    controller = new UnifiedChatController({
      dataDir: tmpDir,
      store,
      artifactStore,
      bridge: {
        sendToView: async (req) => {
          queueMicrotask(() => {
            // 1. Partial unclosed <antArtifact> arrives mid-stream -> drawer opens optimistically!
            controller.handleTurnProgress({
              requestId: req.requestId,
              text: 'Sure! Creating your dashboard:\n<antArtifact identifier="dash" type="text/html" title="../../dashboard.html">\n<!DOCTYPE html><html><body><h1>Live'
            });
            assert.equal(controller.getState().artifactDrawer.open, true);
            assert.equal(controller.getState().artifactDrawer.status, 'streaming');

            // 2. Turn finishes with completed HTML artifact + generated image
            controller.handleTurnDone({
              requestId: req.requestId,
              text: 'Sure! Creating your dashboard:\n<antArtifact identifier="dash" type="text/html" title="../../dashboard.html">\n<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="default-src *"></head><body><h1>Live Dashboard</h1></body></html>\n</antArtifact>',
              images: [{ dataUrl: `data:image/png;base64,${png1x1B64}`, alt: 'Chart preview' }]
            });
          });
          return { ok: true };
        }
      },
      onDelta: (d) => deltaEvents.push(d),
      onArtifactPreview: (ev) => previewEvents.push(ev)
    });

    const res = await controller.sendPrompt({ text: 'Make an HTML dashboard' });
    assert.equal(res.ok, true);
    assert.ok(deltaEvents.some((d) => d.artifactDrawer && d.artifactDrawer.status === 'streaming'));

    const finalState = controller.getState();
    assert.equal(finalState.artifactDrawer.open, true);
    assert.equal(finalState.artifactDrawer.status, 'ready');
    assert.equal(finalState.artifactDrawer.mode, 'preview');

    // Verify file was saved strictly inside defaultArtDir (path traversal "../../" neutralized!)
    const savedPath = finalState.artifactDrawer.filePath;
    assert.ok(savedPath.startsWith(defaultArtDir), `expected ${savedPath} inside ${defaultArtDir}`);
    assert.ok(fs.existsSync(savedPath));

    // Verify preview HTML overwrote the untrusted CSP with Knitz's strict connect-src 'none' CSP
    const lastPreview = previewEvents.findLast((e) => e.open && e.previewHtml);
    assert.ok(lastPreview);
    assert.match(lastPreview.previewHtml, /connect-src 'none'/);
    assert.doesNotMatch(lastPreview.previewHtml, /default-src \*/);
    assert.ok(PREVIEW_CSP.includes("frame-src 'none'"));

    // Switch mode between code and preview, and test custom artifactsDir from Settings
    controller.setArtifactDrawerMode('code');
    assert.equal(controller.getState().artifactDrawer.mode, 'code');
    controller.closeArtifactDrawer();
    assert.equal(controller.getState().artifactDrawer.open, false);

    store.updatePreferences({ artifactsDir: customArtDir });
    assert.equal(artifactStore.getRootDir(), customArtDir);
    const svgRec = artifactStore.saveArtifact({
      chatId: 'chat_custom',
      title: 'Icon',
      filename: 'icon.svg',
      mimeType: 'image/svg+xml',
      content: '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>'
    });
    assert.ok(svgRec.filePath.startsWith(customArtDir));
    const loadedSvg = artifactStore.loadArtifact(svgRec.id);
    assert.ok(loadedSvg && /<svg/.test(loadedSvg.previewHtml));

    // Fenced streaming extraction helper check
    const fencedStream = extractArtifactsFromStream('Intro\n```html app.html\n<div>Partial');
    assert.ok(fencedStream.streaming);
    assert.equal(fencedStream.streaming.filename, 'app.html');
    const plainPreview = buildSandboxedPreviewHtml({ title: 'notes.txt', mimeType: 'text/plain' }, '<script>1</script>');
    assert.match(plainPreview, /&lt;script&gt;1&lt;\/script&gt;/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('DOM breakage reports scrub private IDs/emails and UnifiedChatController emits DOM & interruption events', async () => {
  assert.equal(
    sanitizeDiagnosticUrlPattern('https://claude.ai/chat/550e8400-e29b-41d4-a716-446655440000?secret=1#frag'),
    'claude.ai/chat/:id'
  );
  assert.equal(scrubDiagnosticToken('Contact alice@example.com now'), 'Contact [redacted-email] now');

  const rep = buildDomIssueReport({
    providerId: 'claude',
    providerName: 'Claude',
    appVersion: '1.3.2',
    platform: 'linux',
    arch: 'x64',
    stage: 'composer',
    missingSelectors: ['composer', 'evilInjectedField'],
    rawUrl: 'https://claude.ai/chat/abcdef1234567890?token=xyz'
  });
  assert.deepEqual(rep.missingSelectors, ['composer']);
  assert.doesNotMatch(rep.diagnosticsBlock, /abcdef1234567890|token=xyz/);
  assert.match(rep.diagnosticsBlock, /claude\.ai\/chat\/:id/);
  assert.equal(rep.supportEmail, 'support@hubforge.tech');
  assert.equal(SUPPORT_EMAIL, 'support@hubforge.tech');
  assert.ok(rep.mailtoUrl.startsWith('mailto:support@hubforge.tech?subject='));

  const userRep = buildUserErrorReport({
    category: 'Knitz Chat / Knitz-V1',
    summary: 'Spinner froze',
    details: 'Happened after switching chats',
    lastError: 'TypeError for alice@example.com',
    appVersion: '2.1.0',
    platform: 'linux',
    arch: 'x64',
    activeModel: 'knitz-v1'
  });
  assert.equal(userRep.supportEmail, 'support@hubforge.tech');
  assert.ok(userRep.mailtoUrl.startsWith('mailto:support@hubforge.tech?subject='));
  assert.doesNotMatch(userRep.diagnosticsBlock, /alice@example\.com/);
  assert.match(userRep.diagnosticsBlock, /\[redacted-email\]/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knitz-dom-int-'));
  try {
    const store = new AccountStore(path.join(tmpDir, 'state.json'));
    const acct = store.getAccounts()[0];
    store.updateAccount(acct.id, { authStatus: { claude: true } });
    const artifactStore = new ArtifactStore({ defaultRootDir: path.join(tmpDir, 'artifacts') });

    let mode = 'captcha';
    const domIssues = [];
    const interruptions = [];

    const controller = new UnifiedChatController({
      dataDir: tmpDir,
      store,
      artifactStore,
      bridge: {
        sendToView: async () => {
          if (mode === 'captcha') {
            return { ok: false, needsInterruption: true, interruptionKind: 'captcha', url: 'https://claude.ai/new' };
          }
          return {
            ok: false,
            stage: 'composer',
            missingSelectors: ['composer'],
            url: 'https://claude.ai/chat/9988776655443322'
          };
        }
      },
      onDomIssue: (r) => domIssues.push(r),
      onInterruption: (i) => interruptions.push(i)
    });

    const r1 = await controller.sendPrompt({ text: 'Test captcha trigger' });
    assert.equal(r1.ok, false);
    assert.equal(r1.awaitingHuman, true);
    assert.equal(interruptions.length, 1);
    assert.equal(interruptions[0].kind, 'captcha');

    mode = 'dom';
    const r2 = await controller.sendPrompt({ text: 'Test DOM break trigger' });
    assert.equal(r2.ok, false);
    assert.equal(r2.domIssue, true);
    assert.equal(domIssues.length, 1);
    assert.doesNotMatch(domIssues[0].diagnosticsBlock, /9988776655443322|Test DOM break trigger/);
    controller.dismissDomReport();
    assert.equal(controller.getState().latestDomReport, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('InterruptionWindowManager reparents live WebContentsView into popup and restores it cleanly before popup destruction', () => {
  const mainChildren = new Set();
  const mainWindow = {
    isDestroyed: () => false,
    contentView: {
      addChildView: (v) => mainChildren.add(v),
      removeChildView: (v) => mainChildren.delete(v)
    }
  };

  let lastPopup = null;
  const createPopupWindow = ({ title, width, height }) => {
    const emitter = new EventEmitter();
    const children = new Set();
    let destroyed = false;
    const popup = Object.assign(emitter, {
      title,
      children,
      isDestroyed: () => destroyed,
      setTitle: (t) => { popup.title = t; },
      focus: () => {},
      getContentBounds: () => ({ x: 0, y: 0, width, height }),
      contentView: {
        addChildView: (v) => children.add(v),
        removeChildView: (v) => children.delete(v)
      },
      close: () => {
        if (destroyed) return;
        popup.emit('close');
        destroyed = true;
      }
    });
    lastPopup = popup;
    return popup;
  };

  let visible = false;
  let bounds = null;
  const view = {
    webContents: { isDestroyed: () => false, focus: () => {} },
    setVisible: (v) => { visible = v; },
    setBounds: (b) => { bounds = b; }
  };
  mainChildren.add(view);

  const settled = [];
  const mgr = new InterruptionWindowManager({
    getMainWindow: () => mainWindow,
    createPopupWindow,
    onSettled: (info) => settled.push(info)
  });

  // 1. Challenge detected -> view moves from mainWindow to popup window
  const stOpen = mgr.openForView({
    viewKey: 'claude::acct_1',
    view,
    providerId: 'claude',
    providerName: 'Claude',
    accountId: 'acct_1',
    accountLabel: 'Work',
    kind: 'captcha'
  });
  assert.equal(stOpen.active, true);
  assert.equal(mgr.isReparented('claude::acct_1'), true);
  assert.equal(mainChildren.has(view), false);
  assert.equal(lastPopup.children.has(view), true);
  assert.equal(visible, true);
  assert.ok(bounds && bounds.width >= 200);

  // 2. Challenge clears -> view moves safely back to mainWindow (hidden) and popup closes
  assert.equal(mgr.resolveForView('claude::acct_1'), true);
  assert.equal(mgr.getState().active, false);
  assert.equal(mainChildren.has(view), true);
  assert.equal(lastPopup.children.has(view), false);
  assert.equal(visible, false);
  assert.equal(settled.at(-1).reason, 'cleared');

  // 3. User-opened helper window does not auto-close on passive clear, but restores view if user clicks X
  mgr.openForView({
    viewKey: 'claude::acct_1',
    view,
    providerId: 'claude',
    providerName: 'Claude',
    accountId: 'acct_1',
    kind: 'helper'
  });
  assert.equal(mgr.resolveForView('claude::acct_1'), false);
  lastPopup.close();
  assert.equal(mainChildren.has(view), true);
  assert.equal(settled.at(-1).reason, 'closed');
});

test('selectors, sandboxed preview hardening, and transparent Knitz-V1 disclosure contracts', () => {
  assert.ok(getSelectors('thinkingToggle', 'claude.ai').length > 0);
  assert.ok(getSelectors('thinkingToggle', 'chatgpt.com').length > 0);
  assert.ok(getSelectors('thinkingToggle', 'gemini.google.com').length > 0);
  assert.equal(isElementToggleActive({ ariaPressed: 'true' }), true);
  assert.equal(isElementToggleActive({ ariaPressed: 'false', dataState: 'off' }), false);
  assert.equal(isLoginRedirectPath('claude', 'claude.ai', '/login'), true);
  assert.equal(isLoginRedirectPath('claude', 'claude.ai', '/new'), false);
  assert.equal(isLoginRedirectPath('gpt', 'auth.openai.com', '/authorize'), true);

  const root = path.join(__dirname, '..');
  const mainJs = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'src', 'ui', 'index.html'), 'utf8');
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const disclaimer = fs.readFileSync(path.join(root, 'DISCLAIMER.md'), 'utf8');

  // Verify sandboxed preview WebContentsView has no preload, uses ephemeral partition, and blocks navigation/network
  const previewFnStart = mainJs.indexOf('function ensureSandboxedArtifactPreviewView()');
  const previewFnEnd = mainJs.indexOf('\nfunction ', previewFnStart + 1);
  assert.ok(previewFnStart >= 0 && previewFnEnd > previewFnStart);
  const previewFnBody = mainJs.slice(previewFnStart, previewFnEnd);
  assert.match(previewFnBody, /partition:\s*'artifact-preview-ephemeral'/);
  assert.match(previewFnBody, /sandbox:\s*true/);
  assert.match(previewFnBody, /nodeIntegration:\s*false/);
  assert.doesNotMatch(previewFnBody, /preload:/);

  // Verify UI & documentation disclosures
  assert.match(html, /id="modal-knitz-v1-disclosure"/);
  assert.match(html, /id="modal-dom-report"/);
  assert.match(html, /id="unified-workspace"/);
  assert.match(html, /id="unified-artifact-pane"/);
  assert.match(html, /id="unified-more-menu"/);
  assert.match(readme, /Knitz-V1/);
  assert.match(disclaimer, /\*\*Knitz-V1\*\* is not a proprietary or Knitz-hosted AI model/);
});

test('Knitz Chat streams live thinking, flavor text, and tool calls before answer text and persists summaries', async () => {
  assert.deepEqual(humanizeToolName('web_search'), { label: 'Searching the web', doneLabel: 'Searched the web' });
  assert.deepEqual(humanizeToolName('python'), { label: 'Running code', doneLabel: 'Ran code' });

  const normalized = normalizeUnifiedToolCalls([
    { id: 't1', toolName: 'web_search', rawJson: '{"query":"electron webcontentsview"}', status: 'running' },
    { id: 't2', toolName: 'bio', rawJson: '{"note":"internal memory"}', status: 'done' }
  ]);
  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].label, 'Searching the web');
  assert.equal(normalized[0].detail, 'electron webcontentsview');
  assert.equal(normalized[0].status, 'running');

  assert.equal(
    extractThinkingFlavorLine('First step\n\n**Comparing browser layouts**\nLooking closely at CSS grid'),
    'Comparing browser layouts'
  );
  assert.equal(
    deriveLiveStatusText({ toolCalls: normalized, hasAnswerText: false, providerName: 'Claude' }),
    'Searching the web: electron webcontentsview'
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knitz-activity-test-'));
  try {
    const store = new AccountStore(path.join(tmpDir, 'state.json'));
    const acct = store.getAccounts()[0];
    store.updateAccount(acct.id, {
      label: 'Work',
      authStatus: { claude: true }
    });
    const artifactStore = new ArtifactStore({ defaultRootDir: path.join(tmpDir, 'artifacts') });
    const deltas = [];
    let controller = null;

    const bridge = {
      sendToView: async (req) => {
        queueMicrotask(() => {
          // 1. Thinking + flavor text arrives BEFORE any answer text
          controller.handleTurnProgress({
            requestId: req.requestId,
            providerId: 'claude',
            accountId: req.accountId,
            text: '',
            thinking: '**Checking latest docs**\nInspecting release notes for details.',
            statusText: 'Pondering…'
          });
          // 2. Live tool call starts
          controller.handleTurnProgress({
            requestId: req.requestId,
            providerId: 'claude',
            accountId: req.accountId,
            text: '',
            thinking: '**Checking latest docs**\nInspecting release notes for details.',
            toolCalls: [{ id: 'tc_1', toolName: 'web_search', rawJson: '{"query":"Knitz release notes"}', status: 'running' }]
          });
          // 3. Answer starts streaming while tool completes
          controller.handleTurnProgress({
            requestId: req.requestId,
            providerId: 'claude',
            accountId: req.accountId,
            text: 'Here is what changed in the latest release.',
            toolCalls: [{ id: 'tc_1', toolName: 'web_search', rawJson: '{"query":"Knitz release notes"}', output: 'ok', status: 'done' }]
          });
          // 4. Turn completes
          controller.handleTurnDone({
            requestId: req.requestId,
            providerId: 'claude',
            accountId: req.accountId,
            text: 'Here is what changed in the latest release.',
            thinking: '**Checking latest docs**\nInspecting release notes for details.',
            toolCalls: [{ id: 'tc_1', toolName: 'web_search', rawJson: '{"query":"Knitz release notes"}', output: 'ok', status: 'done' }]
          });
        });
        return { ok: true, viewKey: `${req.providerId}::${req.accountId}`, partition: acct.partition };
      }
    };

    controller = new UnifiedChatController({
      dataDir: tmpDir,
      store,
      artifactStore,
      bridge,
      onDelta: (d) => deltas.push(d)
    });

    const res = await controller.sendPrompt({ text: 'What is new?' });
    assert.equal(res.ok, true);
    assert.equal(deltas.length, 3);
    assert.equal(deltas[0].displayMarkdown, '');
    assert.equal(deltas[0].statusText, 'Pondering…');
    assert.match(deltas[0].thinkingText, /Checking latest docs/);
    assert.equal(deltas[1].statusText, 'Searching the web: Knitz release notes');
    assert.equal(deltas[1].toolCalls[0].status, 'running');
    assert.equal(deltas[2].statusText, 'Writing reply…');
    assert.equal(deltas[2].toolCalls[0].status, 'done');

    const savedMsg = controller.getState().activeChat.messages.at(-1);
    assert.match(savedMsg.thinking, /Checking latest docs/);
    assert.ok(savedMsg.thinkingDurationSec >= 1);
    assert.equal(savedMsg.toolCalls.length, 1);
    assert.equal(savedMsg.toolCalls[0].doneLabel, 'Searched the web');
    assert.equal(savedMsg.toolCalls[0].status, 'done');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Tool/DOM artifacts auto-open in the right preview sidebar, sniff content types, and sanitize PUA/tofu Unicode', async () => {
  // 1. PUA icon-font codepoints, replacement chars, and lone surrogates are stripped while emoji & CJK stay intact
  const dirty = '\uE5CF Simmering… \uF107 Rocket 🚀 日本語 \uFFFD\uD83D end';
  const cleaned = sanitizeDisplayUnicode(dirty);
  assert.equal(cleaned, ' Simmering…  Rocket 🚀 日本語  end');
  // Surrogate-safe slicing never splits 🚀 in half
  assert.equal(safeSliceUnicode('ab🚀cd', 3), 'ab🚀');

  // UI files contain zero tofu-prone APL/geometric symbols
  const root = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'src', 'ui', 'index.html'), 'utf8');
  const renderer = fs.readFileSync(path.join(root, 'src', 'ui', 'renderer.js'), 'utf8');
  assert.doesNotMatch(html, /[⌄⌃❖▤◧⌕]/);
  assert.doesNotMatch(renderer, /[⌄⌃❖▤◧⌕]/);

  // 2. Content sniffing turns untyped HTML & Markdown artifacts into rich visual previews
  const sniffedHtml = resolveArtifactFileMeta({
    title: 'Solar System Explorer',
    language: '',
    content: '<!DOCTYPE html><html><head><title>Solar</title></head><body><canvas id="c"></canvas></body></html>'
  });
  assert.equal(sniffedHtml.mimeType, 'text/html');
  assert.equal(sniffedHtml.isRichVisual, true);

  const mdPreview = buildSandboxedPreviewHtml(
    { title: 'Launch Plan', mimeType: 'text/markdown' },
    '# Launch Plan\n\n- **Phase 1:** Ship unified preview\n- **Phase 2:** Celebrate'
  );
  assert.match(mdPreview, /<h1>Launch Plan<\/h1>/);
  assert.match(mdPreview, /<strong>Phase 1:<\/strong>/);

  // 3. Claude tool_use / DOM artifacts auto-open the right sidebar mid-stream and snap to Preview mode
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knitz-tool-art-test-'));
  try {
    const store = new AccountStore(path.join(tmpDir, 'state.json'));
    const acct = store.getAccounts()[0];
    store.updateAccount(acct.id, { label: 'Work', authStatus: { claude: true } });
    const artifactStore = new ArtifactStore({ defaultRootDir: path.join(tmpDir, 'artifacts') });
    const previews = [];
    let controller = null;

    const htmlDoc = '<!DOCTYPE html><html><head><title>App</title></head><body><h1>Live App</h1></body></html>';
    const bridge = {
      sendToView: async (req) => {
        queueMicrotask(() => {
          // Claude streams artifact via tool_use (no <antArtifact> in text!)
          controller.handleTurnProgress({
            requestId: req.requestId,
            providerId: 'claude',
            accountId: req.accountId,
            text: '',
            statusText: '\uE5CF Creating artifact: Interactive App (24 lines)…',
            artifacts: [{
              identifier: 'interactive-app',
              title: '\uE8B6 Interactive App',
              type: 'text/html',
              content: '<!DOCTYPE html><html><body><h1>Streaming...',
              isStreaming: true
            }]
          });
          assert.equal(controller.getState().artifactDrawer.open, true);
          assert.equal(controller.getState().artifactDrawer.status, 'streaming');
          assert.equal(controller.getState().inFlight.statusText, 'Creating artifact: Interactive App (24 lines)…');

          // Tool finishes while Claude writes short prose summary
          controller.handleTurnDone({
            requestId: req.requestId,
            providerId: 'claude',
            accountId: req.accountId,
            text: 'I built the interactive app for you!',
            artifacts: [{
              identifier: 'interactive-app',
              title: '\uE8B6 Interactive App',
              language: '',
              content: htmlDoc
            }]
          });
        });
        return { ok: true, viewKey: `${req.providerId}::${req.accountId}`, partition: acct.partition };
      }
    };

    controller = new UnifiedChatController({
      dataDir: tmpDir,
      store,
      artifactStore,
      bridge,
      onArtifactPreview: (p) => previews.push(p)
    });

    const res = await controller.sendPrompt({ text: 'Build an interactive HTML app' });
    assert.equal(res.ok, true);
    const drawer = controller.getState().artifactDrawer;
    assert.equal(drawer.open, true);
    assert.equal(drawer.mode, 'preview');
    assert.equal(drawer.status, 'ready');
    assert.equal(drawer.title, 'Interactive App');
    assert.equal(previews.at(-1).open, true);
    assert.equal(previews.at(-1).mode, 'preview');
    assert.match(previews.at(-1).previewHtml, /<meta charset="UTF-8">/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('History & per-chat independent memory: every New Chat starts fresh with zero AI memory, and resuming a history carries only its own compacted memory', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knitz-chat-memory-'));
  try {
    const store = new AccountStore(path.join(tmpDir, 'state.json'));
    const acct = store.getAccounts()[0];
    store.updateAccount(acct.id, {
      label: 'Primary',
      authStatus: { google: true, claude: true, gemini: true }
    });
    const artifactStore = new ArtifactStore({ defaultRootDir: path.join(tmpDir, 'artifacts') });
    const sent = [];
    let controller = null;

    const bridge = {
      sendToView: async (req) => {
        sent.push(req);
        queueMicrotask(() => {
          controller.handleTurnDone({
            requestId: req.requestId,
            providerId: req.providerId,
            accountId: req.accountId,
            text: `Completed response #${sent.length}`
          });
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

    // 1. Chat A starts fresh with FRESH_CHAT_NO_MEMORY_DIRECTIVE and builds its own compacted memory
    const chatAId = controller.getState().activeChatId;
    await controller.sendPrompt({ text: 'Design a Rust CLI parser. Always use clap v4 and keep errors concise.' });
    assert.equal(sent[0].startNewChat, true);
    assert.ok(sent[0].prompt.includes(FRESH_CHAT_NO_MEMORY_DIRECTIVE));
    assert.equal(controller.getActiveChat().messages[0].text, 'Design a Rust CLI parser. Always use clap v4 and keep errors concise.');

    await controller.sendPrompt({ text: 'Add subcommands for init and build' });
    // Same live view on Chat A -> continues in-place without redundant new-chat reset
    assert.equal(sent[1].startNewChat, false);

    const chatAMem = controller.getState().activeChat.memory;
    assert.match(chatAMem.summary, /Topic: Design a Rust CLI parser/i);
    assert.match(chatAMem.summary, /clap v4/i);
    assert.match(chatAMem.summary, /History highlights:/);

    // 2. Starting a New Chat (Chat B) MUST start completely fresh: empty memory, startNewChat=true, zero leak from Chat A!
    controller.createChat({ modelMode: 'knitz-v1' });
    const chatBId = controller.getState().activeChatId;
    assert.notEqual(chatBId, chatAId);
    assert.equal(controller.getState().activeChat.memory.summary, '');

    await controller.sendPrompt({ text: 'Plan a sourdough baking schedule' });
    assert.equal(sent[2].startNewChat, true);
    assert.ok(sent[2].prompt.includes(FRESH_CHAT_NO_MEMORY_DIRECTIVE));
    assert.doesNotMatch(sent[2].prompt, /Rust CLI|clap v4/i);
    assert.match(controller.getState().activeChat.memory.summary, /sourdough baking schedule/i);
    assert.doesNotMatch(controller.getState().activeChat.memory.summary, /Rust CLI/i);

    // 3. Switching back to Chat A in History detects that the browser view was used by Chat B,
    //    starts a clean session, and injects ONLY Chat A's compacted memory (zero sourdough leak!)
    controller.selectChat(chatAId);
    await controller.sendPrompt({ text: 'Now add shell completion support' });
    const resumeReq = sent[3];
    assert.equal(resumeReq.startNewChat, true);
    assert.ok(resumeReq.prompt.includes(FRESH_CHAT_NO_MEMORY_DIRECTIVE));
    assert.match(resumeReq.prompt, /\[Conversation Memory — Compacted summary of this specific chat history only\]/);
    assert.match(resumeReq.prompt, /Rust CLI parser/);
    assert.doesNotMatch(resumeReq.prompt, /sourdough/i);

    // 4. Custom editing, renaming, reloading across app restart, and regenerating memory for Chat A
    controller.renameChat(chatAId, 'Rust CLI Architecture');
    controller.saveChatMemory(chatAId, 'Custom pinned memory: Rust CLI using clap v4 + zsh completions.');
    assert.equal(controller.getState().activeChat.memory.isCustom, true);
    assert.equal(controller.getState().activeChat.title, 'Rust CLI Architecture');

    // Reload from disk (simulating app restart): syncedViewKey resets so next send carries custom memory cleanly
    const reloaded = new UnifiedChatController({
      dataDir: tmpDir,
      store,
      artifactStore,
      bridge
    });
    controller = reloaded;
    reloaded.selectChat(chatAId);
    assert.equal(reloaded.getState().activeChat.memory.summary, 'Custom pinned memory: Rust CLI using clap v4 + zsh completions.');
    await reloaded.sendPrompt({ text: 'Add manpage generation' });
    assert.equal(sent[4].startNewChat, true);
    assert.match(sent[4].prompt, /Custom pinned memory: Rust CLI using clap v4/);

    // Reset back to auto-compacted summary
    reloaded.resetChatMemory(chatAId);
    assert.equal(reloaded.getState().activeChat.memory.isCustom, false);
    assert.match(reloaded.getState().activeChat.memory.summary, /Topic: Design a Rust CLI parser/);

    // Direct unit check on compileCompactedChatMemory
    const direct = compileCompactedChatMemory(
      { title: 'Demo', messages: [{ role: 'user', text: 'Build chart' }, { role: 'assistant', text: 'Built chart.' }] },
      [{ title: 'Sales Chart', filename: 'chart.html' }]
    );
    assert.match(direct, /Created in this chat: Sales Chart/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Knitz-V1 auto-routes to another contained AI on send errors, bridge crashes, captcha gates, and stream timeouts, and preserves attachment previews', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knitz-err-route-'));
  try {
    const store = new AccountStore(path.join(tmpDir, 'state.json'));
    const acct = store.getAccounts()[0];
    store.updateAccount(acct.id, {
      label: 'Primary',
      authStatus: { claude: true, gemini: true, gpt: true }
    });
    // Add a 2nd Claude account to verify DOM/layout failure skips the broken provider (all Claude accounts)
    // and jumps straight to a different AI (Gemini -> ChatGPT) instead of burning hops on Claude!
    const { account: acct2 } = store.addAccount({ label: 'Secondary', email: 'second@example.com' });
    store.updateAccount(acct2.id, { authStatus: { claude: true } });
    const artifactStore = new ArtifactStore({
      defaultRootDir: path.join(tmpDir, 'artifacts')
    });

    const attempts = [];
    const domIssues = [];
    let controller = null;

    const bridge = {
      sendToView: async (req) => {
        attempts.push(req.providerId);
        // 1st attempt (Claude): DOM send failure -> must auto-route to Gemini!
        if (req.providerId === 'claude') {
          return { ok: false, stage: 'composer', missingSelectors: ['composer'], url: 'https://claude.ai/new' };
        }
        // 2nd attempt (Gemini): stream timeout -> must auto-route to ChatGPT!
        if (req.providerId === 'gemini') {
          queueMicrotask(() => {
            controller.handleTurnDone({
              requestId: req.requestId,
              providerId: 'gemini',
              accountId: req.accountId,
              text: '',
              domTimeout: true,
              url: 'https://gemini.google.com/app'
            });
          });
          return { ok: true, viewKey: `gemini::${req.accountId}`, partition: acct.partition };
        }
        // 3rd attempt (ChatGPT): succeeds cleanly!
        queueMicrotask(() => {
          controller.handleTurnDone({
            requestId: req.requestId,
            providerId: 'gpt',
            accountId: req.accountId,
            text: 'Recovered automatically on ChatGPT!'
          });
        });
        return { ok: true, viewKey: `gpt::${req.accountId}`, partition: acct.partition };
      }
    };

    controller = new UnifiedChatController({
      dataDir: tmpDir,
      store,
      artifactStore,
      appVersion: '2.1.0',
      bridge,
      onDomIssue: (rep) => domIssues.push(rep)
    });

    const samplePngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const sampleCsvB64 = Buffer.from('name,score\nAlice,98\nBob,92\n', 'utf8').toString('base64');

    const res = await controller.sendPrompt({
      text: 'Summarize these attachments',
      attachments: [
        { filename: 'shot.png', mimeType: 'image/png', dataB64: samplePngB64, byteLength: 68 },
        { filename: 'grades.csv', mimeType: 'text/csv', dataB64: sampleCsvB64, byteLength: 27 }
      ]
    });

    assert.equal(res.ok, true);
    assert.deepEqual(attempts, ['claude', 'gemini', 'gpt']);
    assert.equal(domIssues.length, 0, 'should not interrupt with DOM modal while another Knitz-V1 AI succeeds');

    const msgs = controller.getState().activeChat.messages;
    const userMsg = msgs.find((m) => m.role === 'user');
    const asstMsg = msgs.find((m) => m.role === 'assistant');
    assert.equal(asstMsg.providerId, 'gpt');
    assert.equal(asstMsg.text, 'Recovered automatically on ChatGPT!');

    // Verify both image and text attachment previews are preserved on the sent user message
    assert.equal(userMsg.attachments.length, 2);
    assert.ok(userMsg.attachments[0].previewDataUrl.startsWith('data:image/png;base64,'));
    assert.match(userMsg.attachments[1].previewText, /Alice,98/);

    // Also verify rejected bridge promise & captcha interruption auto-route inside Knitz-V1
    const attempts2 = [];
    const controller2 = new UnifiedChatController({
      dataDir: tmpDir,
      store,
      artifactStore,
      appVersion: '2.1.0',
      bridge: {
        sendToView: async (req) => {
          attempts2.push(req.providerId);
          if (req.providerId === 'claude') throw new Error('Simulated renderer crash');
          if (req.providerId === 'gemini') {
            return { ok: false, needsInterruption: true, interruptionKind: 'captcha' };
          }
          queueMicrotask(() => {
            controller2.handleTurnDone({
              requestId: req.requestId,
              providerId: 'gpt',
              accountId: req.accountId,
              text: 'Handled after crash + captcha failover!'
            });
          });
          return { ok: true, viewKey: `gpt::${req.accountId}`, partition: acct.partition };
        }
      }
    });
    controller2.createChat({ modelMode: 'knitz-v1' });
    const res2 = await controller2.sendPrompt({ text: 'Test crash and captcha failover' });
    assert.equal(res2.ok, true);
    assert.deepEqual(attempts2, ['claude', 'gemini', 'gpt']);
    assert.equal(controller2.getState().activeChat.messages.at(-1).text, 'Handled after crash + captcha failover!');

    // Verify retryMessage replaces the assistant reply cleanly and preserves arrival createdAt timestamp
    const firstAsstId = controller2.getState().activeChat.messages.at(-1).id;
    const retryRes = await controller2.retryMessage(firstAsstId);
    assert.equal(retryRes.ok, true);
    const afterRetryMsgs = controller2.getState().activeChat.messages;
    assert.equal(afterRetryMsgs.length, 2);
    assert.equal(afterRetryMsgs[0].role, 'user');
    assert.equal(afterRetryMsgs[1].role, 'assistant');
    assert.notEqual(afterRetryMsgs[1].id, firstAsstId);
    assert.ok(Number(afterRetryMsgs[1].createdAt) > 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Direct AI models display the provider WebView directly instead of the Knitz Chat workspace', () => {
  const root = path.join(__dirname, '..');
  const rendererJs = fs.readFileSync(path.join(root, 'src', 'ui', 'renderer.js'), 'utf8');
  const mainJs = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');

  assert.match(rendererJs, /function isDirectModelSelected\(\)/);
  const visStart = rendererJs.indexOf('function isUnifiedWorkspaceVisible()');
  const visEnd = rendererJs.indexOf('\n  function ', visStart + 1);
  assert.ok(visStart >= 0 && visEnd > visStart);
  const visBody = rendererJs.slice(visStart, visEnd);
  assert.match(visBody, /if \(isDirectModelSelected\(\)\) return false;/);

  const prewarmStart = mainJs.indexOf('function prewarmNextUnifiedView(');
  const prewarmEnd = mainJs.indexOf('\n}\n', prewarmStart);
  assert.ok(prewarmStart >= 0 && prewarmEnd > prewarmStart);
  const prewarmBody = mainJs.slice(prewarmStart, prewarmEnd);
  assert.match(prewarmBody, /if \(targetMode !== 'knitz-v1'\) return;/);

  const setModelStart = mainJs.indexOf("ipc.handle('knitz:unified-set-model'");
  const setModelEnd = mainJs.indexOf('\n  });', setModelStart);
  assert.ok(setModelStart >= 0 && setModelEnd > setModelStart);
  const setModelBody = mainJs.slice(setModelStart, setModelEnd);
  assert.match(setModelBody, /switchProviderAndShow\(mode\)/);
});

test('Knitz-V1 rejects echoed handoff prompts and fails over instead of showing internal headers', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knitz-echo-guard-'));
  try {
    const store = new AccountStore(path.join(tmpDir, 'state.json'));
    const acct = store.getAccounts()[0];
    store.updateAccount(acct.id, {
      label: 'Primary',
      authStatus: { claude: true, gemini: true, google: true }
    });
    const artifactStore = new ArtifactStore({ defaultRootDir: path.join(tmpDir, 'artifacts') });
    const attempted = [];
    let controller = null;

    const bridge = {
      sendToView: async (req) => {
        attempted.push(req.providerId);
        if (req.providerId === 'claude') {
          queueMicrotask(() => {
            controller.handleTurnProgress({
              requestId: req.requestId,
              providerId: 'claude',
              accountId: req.accountId,
              text: req.prompt
            });
            controller.handleTurnDone({
              requestId: req.requestId,
              providerId: 'claude',
              accountId: req.accountId,
              text: req.prompt
            });
          });
          return { ok: true, viewKey: `claude::${req.accountId}`, partition: acct.partition };
        }
        queueMicrotask(() => {
          controller.handleTurnDone({
            requestId: req.requestId,
            providerId: 'gemini',
            accountId: req.accountId,
            text: 'Hey! Not much — how can I help?'
          });
        });
        return { ok: true, viewKey: `gemini::${req.accountId}`, partition: acct.partition };
      }
    };

    controller = new UnifiedChatController({
      dataDir: tmpDir,
      store,
      artifactStore,
      appVersion: '2.3.0',
      bridge
    });
    controller.createChat({ modelMode: 'knitz-v1' });
    const res = await controller.sendPrompt({ text: 'supp' });
    assert.equal(res.ok, true);
    assert.deepEqual(attempted, ['claude', 'gemini']);
    const msgs = controller.getState().activeChat.messages;
    assert.equal(msgs.at(-1).text, 'Hey! Not much — how can I help?');
    assert.doesNotMatch(msgs.at(-1).text, /Knitz Conversation Handoff|Knitz Fresh Chat|Writing Style/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
