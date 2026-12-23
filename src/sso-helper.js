// @ts-check
'use strict';

const PROMPT_RETRY_COOLDOWN_MS = 1800;
const SILENT_STALL_RETRY_COOLDOWN_MS = 4500;
const MAX_SSO_STEP_ATTEMPTS = 3;
const POPUP_CLOSE_IPC_GRACE_MS = 450;

/**
 * Track how far an OAuth popup navigated so GIS `gis_transform` popups (which stay on
 * `accounts.google.com/gsi/transform` and postMessage the opener) and provider-callback
 * popups (e.g. `/login/popup-google-auth`) are both recognized as having completed the flow.
 * @param {string} rawUrl
 * @param {{ visitedGoogle?: boolean, completedTrip?: boolean }} [prevState]
 * @returns {{ visitedGoogle: boolean, completedTrip: boolean, host: string, pathname: string }}
 */
function classifyOAuthPopupNavigation(rawUrl, prevState = {}) {
  let visitedGoogle = Boolean(prevState && prevState.visitedGoogle);
  let completedTrip = Boolean(prevState && prevState.completedTrip);
  let host = '';
  let pathname = '';

  try {
    const u = new URL(rawUrl);
    host = u.hostname.toLowerCase();
    pathname = u.pathname || '';
    const lowerPath = pathname.toLowerCase();

    if (host === 'accounts.google.com') {
      visitedGoogle = true;
      if (lowerPath === '/gsi/transform' || lowerPath.startsWith('/gsi/transform/')) {
        completedTrip = true;
      }
    } else if (visitedGoogle && /(^|\.)(claude\.ai|anthropic\.com|chatgpt\.com|openai\.com)$/.test(host)) {
      completedTrip = true;
    }
  } catch (_) {}

  return { visitedGoogle, completedTrip, host, pathname };
}

/**
 * After OAuth cookies arrive, avoid interrupting a Claude view that has already navigated
 * past `/login` (e.g. `/new` or `/onboarding`), while still reloading views stuck on login/blank pages.
 * @param {string} providerId
 * @param {string | null | undefined} currentUrl
 * @returns {boolean}
 */
function shouldReloadProviderViewAfterOAuth(providerId, currentUrl) {
  if (!currentUrl || currentUrl === 'about:blank') return true;
  if (providerId !== 'claude') return true;
  try {
    const u = new URL(currentUrl);
    const h = u.hostname.toLowerCase();
    const p = (u.pathname || '').toLowerCase();
    if (h.endsWith('claude.ai') && p && p !== '/' && !p.startsWith('/login')) {
      return false;
    }
  } catch (_) {}
  return true;
}

/**
 * Detect Google's in-page embedded-browser block ("Couldn't sign you in — This browser or app may not be secure"),
 * which modern accounts.google.com often renders via XHR on `/v3/signin/identifier` without changing the URL to `/rejected`.
 * @param {unknown} text
 * @returns {boolean}
 */
function isGoogleUnsafeBrowserText(text) {
  if (!text) return false;
  const normalized = String(text).replace(/\s+/g, ' ');
  return (
    /browser\s+or\s+app\s+may\s+not\s+be\s+secure/i.test(normalized) ||
    /disallowed_useragent/i.test(normalized) ||
    (/couldn['’]?t\s+sign\s+you\s+in/i.test(normalized) && /try\s+using\s+a\s+different\s+browser|supported\s+browser/i.test(normalized))
  );
}

/**
 * Detect provider error banners indicating the Google OAuth popup window
 * failed to open (e.g. Claude's "Google didn't open. Press Continue with Google again.").
 * @param {unknown} text
 * @returns {boolean}
 */
function isGooglePopupRetryPromptText(text) {
  if (!text) return false;
  const normalized = String(text).replace(/\s+/g, ' ');
  return (
    /google\s+didn['’]?t\s+open/i.test(normalized) ||
    /press\s+continue\s+with\s+google\s+again/i.test(normalized) ||
    /(?:sign[- ]in|login|popup)\s+window\s+didn['’]?t\s+open/i.test(normalized)
  );
}

/**
 * Decide whether an automated SSO click step should execute or retry.
 * - Normal steps (`allowPopupRetry: false`) execute once per origin+pathname.
 * - OAuth popup launcher steps (`allowPopupRetry: true`) allow:
 *   1. One silent retry after 4.5s if the initial click hit an unhydrated SSR button and no popup opened.
 *   2. One prompt-driven retry after 1.8s if the page displays a "Google didn't open" retry message.
 *   Capped strictly so automation never loops indefinitely.
 * @param {{ count?: number, lastClickedAt?: number, exhausted?: boolean, retriedForPrompt?: boolean } | null | undefined} prevState
 * @param {{ now?: number, allowPopupRetry?: boolean, retryPromptVisible?: boolean }} [options]
 * @returns {{ shouldClick: boolean, isRetry?: boolean, markPromptRetried?: boolean }}
 */
function evaluateSsoStepAttempt(
  prevState,
  {
    now = Date.now(),
    allowPopupRetry = false,
    retryPromptVisible = false
  } = {}
) {
  if (!prevState) {
    return {
      shouldClick: true,
      isRetry: false,
      markPromptRetried: false
    };
  }

  if (prevState.exhausted || !allowPopupRetry) {
    return { shouldClick: false };
  }

  if (prevState.count >= MAX_SSO_STEP_ATTEMPTS) {
    return { shouldClick: false };
  }

  const elapsed = now - (prevState.lastClickedAt || 0);

  if (retryPromptVisible && !prevState.retriedForPrompt) {
    if (elapsed >= PROMPT_RETRY_COOLDOWN_MS) {
      return {
        shouldClick: true,
        isRetry: true,
        markPromptRetried: true
      };
    }
    return { shouldClick: false };
  }

  if (!retryPromptVisible && prevState.count === 1 && elapsed >= SILENT_STALL_RETRY_COOLDOWN_MS) {
    return {
      shouldClick: true,
      isRetry: true,
      markPromptRetried: false
    };
  }

  return { shouldClick: false };
}

module.exports = {
  PROMPT_RETRY_COOLDOWN_MS,
  SILENT_STALL_RETRY_COOLDOWN_MS,
  MAX_SSO_STEP_ATTEMPTS,
  POPUP_CLOSE_IPC_GRACE_MS,
  isGoogleUnsafeBrowserText,
  isGooglePopupRetryPromptText,
  evaluateSsoStepAttempt,
  classifyOAuthPopupNavigation,
  shouldReloadProviderViewAfterOAuth
};
