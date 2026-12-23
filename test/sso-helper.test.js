'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  PROMPT_RETRY_COOLDOWN_MS,
  SILENT_STALL_RETRY_COOLDOWN_MS,
  MAX_SSO_STEP_ATTEMPTS,
  classifyOAuthPopupNavigation,
  shouldReloadProviderViewAfterOAuth,
  isGoogleUnsafeBrowserText,
  isGooglePopupRetryPromptText,
  evaluateSsoStepAttempt
} = require('../src/sso-helper');

test('classifyOAuthPopupNavigation completes on the Google GIS transform page', () => {
  assert.deepEqual(classifyOAuthPopupNavigation('https://accounts.google.com/gsi/transform'), {
    visitedGoogle: true,
    completedTrip: true,
    host: 'accounts.google.com',
    pathname: '/gsi/transform'
  });
  assert.equal(classifyOAuthPopupNavigation('https://Accounts.Google.com/GSI/Transform/x').completedTrip, true);
  assert.equal(classifyOAuthPopupNavigation('https://accounts.google.com/gsi/transformer').completedTrip, false);

  const chooser = classifyOAuthPopupNavigation('https://accounts.google.com/v3/signin/accountchooser');
  assert.equal(chooser.visitedGoogle, true);
  assert.equal(chooser.completedTrip, false);
});

test('classifyOAuthPopupNavigation completes on a provider callback only after Google', () => {
  assert.equal(classifyOAuthPopupNavigation('https://claude.ai/login/popup-google-auth').completedTrip, false);

  const afterGoogle = { visitedGoogle: true, completedTrip: false };
  for (const url of [
    'https://claude.ai/login/popup-google-auth?code=abc',
    'https://console.anthropic.com/callback',
    'https://chatgpt.com/auth/callback',
    'https://auth.openai.com/callback'
  ]) {
    assert.equal(classifyOAuthPopupNavigation(url, afterGoogle).completedTrip, true, url);
  }
  assert.equal(classifyOAuthPopupNavigation('https://notclaude.ai.example.com/', afterGoogle).completedTrip, false);
});

test('classifyOAuthPopupNavigation keeps the previous state for invalid URLs', () => {
  assert.deepEqual(classifyOAuthPopupNavigation('not a url', { visitedGoogle: true, completedTrip: true }), {
    visitedGoogle: true,
    completedTrip: true,
    host: '',
    pathname: ''
  });
  assert.deepEqual(classifyOAuthPopupNavigation(undefined, null), {
    visitedGoogle: false,
    completedTrip: false,
    host: '',
    pathname: ''
  });
});

test('shouldReloadProviderViewAfterOAuth reloads blank and non-Claude views', () => {
  assert.equal(shouldReloadProviderViewAfterOAuth('claude', ''), true);
  assert.equal(shouldReloadProviderViewAfterOAuth('claude', undefined), true);
  assert.equal(shouldReloadProviderViewAfterOAuth('claude', 'about:blank'), true);
  assert.equal(shouldReloadProviderViewAfterOAuth('gpt', 'https://chatgpt.com/c/123'), true);
  assert.equal(shouldReloadProviderViewAfterOAuth('gemini', 'https://claude.ai/new'), true);
  assert.equal(shouldReloadProviderViewAfterOAuth('claude', 'not a url'), true);
});

test('shouldReloadProviderViewAfterOAuth reloads Claude on /login but not past it', () => {
  assert.equal(shouldReloadProviderViewAfterOAuth('claude', 'https://claude.ai/login'), true);
  assert.equal(shouldReloadProviderViewAfterOAuth('claude', 'https://claude.ai/login/popup-google-auth'), true);
  assert.equal(shouldReloadProviderViewAfterOAuth('claude', 'https://claude.ai/'), true);
  assert.equal(shouldReloadProviderViewAfterOAuth('claude', 'https://claude.ai/new'), false);
  assert.equal(shouldReloadProviderViewAfterOAuth('claude', 'https://claude.ai/chat/abc'), false);
});

test('isGooglePopupRetryPromptText matches popup retry prompts', () => {
  for (const text of [
    "Google didn't open. Press Continue with Google again.",
    'Google didn’t open.',
    'GOOGLE  DIDNT\nOPEN',
    'Please press continue with Google again',
    "The sign-in window didn't open",
    "Sign\nin window didn't open",
    'Login window didnt open',
    'popup window didn’t open'
  ]) {
    assert.equal(isGooglePopupRetryPromptText(text), true, text);
  }
});

test('isGooglePopupRetryPromptText rejects other text and empty input', () => {
  for (const text of ['', null, undefined, 'Continue with Google', 'Google opened', 'The window did not open']) {
    assert.equal(isGooglePopupRetryPromptText(text), false, String(text));
  }
});

test('isGoogleUnsafeBrowserText detects Google embedded-browser rejection screens', () => {
  for (const text of [
    "Couldn't sign you in\nThis browser or app may not be secure. Learn more\nTry using a different browser.",
    'This browser or app may not be secure',
    'Error 403: disallowed_useragent',
    "Couldn’t sign you in — If you're already using a supported browser, you can try again to sign in."
  ]) {
    assert.equal(isGoogleUnsafeBrowserText(text), true, text);
  }
  for (const text of ['', null, undefined, 'Sign in with Google', 'Choose an account to continue to Claude']) {
    assert.equal(isGoogleUnsafeBrowserText(text), false, String(text));
  }
});

test('evaluateSsoStepAttempt always clicks on the first attempt', () => {
  assert.deepEqual(evaluateSsoStepAttempt(undefined), { shouldClick: true, isRetry: false, markPromptRetried: false });
  assert.deepEqual(evaluateSsoStepAttempt(null, { allowPopupRetry: true }), {
    shouldClick: true,
    isRetry: false,
    markPromptRetried: false
  });
});

test('evaluateSsoStepAttempt never retries steps without allowPopupRetry or once exhausted', () => {
  const prev = { count: 1, lastClickedAt: 0 };
  assert.deepEqual(evaluateSsoStepAttempt(prev, { now: 60000, retryPromptVisible: true }), { shouldClick: false });
  assert.deepEqual(
    evaluateSsoStepAttempt({ ...prev, exhausted: true }, { now: 60000, allowPopupRetry: true, retryPromptVisible: true }),
    { shouldClick: false }
  );
});

test('evaluateSsoStepAttempt retries silently once after the stall cooldown', () => {
  const prev = { count: 1, lastClickedAt: 1000 };
  const opts = { allowPopupRetry: true };
  assert.deepEqual(evaluateSsoStepAttempt(prev, { ...opts, now: 1000 + SILENT_STALL_RETRY_COOLDOWN_MS - 1 }), {
    shouldClick: false
  });
  assert.deepEqual(evaluateSsoStepAttempt(prev, { ...opts, now: 1000 + SILENT_STALL_RETRY_COOLDOWN_MS }), {
    shouldClick: true,
    isRetry: true,
    markPromptRetried: false
  });
  assert.deepEqual(evaluateSsoStepAttempt({ count: 2, lastClickedAt: 0 }, { ...opts, now: 60000 }), {
    shouldClick: false
  });
});

test('evaluateSsoStepAttempt retries once for a visible prompt after its cooldown', () => {
  const prev = { count: 1, lastClickedAt: 1000 };
  const opts = { allowPopupRetry: true, retryPromptVisible: true };
  assert.deepEqual(evaluateSsoStepAttempt(prev, { ...opts, now: 1000 + PROMPT_RETRY_COOLDOWN_MS - 1 }), {
    shouldClick: false
  });
  assert.deepEqual(evaluateSsoStepAttempt(prev, { ...opts, now: 1000 + PROMPT_RETRY_COOLDOWN_MS }), {
    shouldClick: true,
    isRetry: true,
    markPromptRetried: true
  });
  assert.deepEqual(
    evaluateSsoStepAttempt({ count: 2, lastClickedAt: 0 }, { ...opts, now: 60000 }),
    { shouldClick: true, isRetry: true, markPromptRetried: true }
  );
  assert.deepEqual(
    evaluateSsoStepAttempt({ count: 2, lastClickedAt: 0, retriedForPrompt: true }, { ...opts, now: 60000 }),
    { shouldClick: false }
  );
});

test('evaluateSsoStepAttempt stops at the attempt cap', () => {
  assert.equal(MAX_SSO_STEP_ATTEMPTS, 3);
  assert.deepEqual(
    evaluateSsoStepAttempt(
      { count: MAX_SSO_STEP_ATTEMPTS, lastClickedAt: 0 },
      { now: 60000, allowPopupRetry: true, retryPromptVisible: true }
    ),
    { shouldClick: false }
  );
});
