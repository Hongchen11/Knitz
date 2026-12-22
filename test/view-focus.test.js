'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  isLayoutReadyForActiveView,
  resolveFocusTarget,
  matchAppShortcut,
  PROVIDER_SHORTCUT_ORDER
} = require('../src/view-focus');

test('isLayoutReadyForActiveView checks metrics, overlay state, and minimum size', () => {
  assert.equal(isLayoutReadyForActiveView(null), false);
  assert.equal(isLayoutReadyForActiveView(undefined), false);
  assert.equal(isLayoutReadyForActiveView({ overlayOpen: true, width: 800, height: 600 }), false);
  assert.equal(isLayoutReadyForActiveView({ overlayOpen: false, width: 10, height: 600 }), false);
  assert.equal(isLayoutReadyForActiveView({ overlayOpen: false, width: 800, height: 10 }), false);
  assert.equal(isLayoutReadyForActiveView({ overlayOpen: false, width: 11, height: 11 }), true);
  assert.equal(isLayoutReadyForActiveView({ width: 1280, height: 720 }), true);
});

test('resolveFocusTarget selects none, shell, or active-view correctly', () => {
  assert.equal(resolveFocusTarget(), 'none');
  assert.equal(resolveFocusTarget({ windowFocused: false, preferActiveView: false }), 'none');
  assert.equal(resolveFocusTarget({ windowFocused: true, activeViewVisible: false, hasActiveView: true }), 'shell');
  assert.equal(resolveFocusTarget({ windowFocused: true, activeViewVisible: true, hasActiveView: false }), 'shell');
  assert.equal(
    resolveFocusTarget({ windowFocused: true, activeViewVisible: false, hasActiveView: false, shellFocused: true }),
    'none'
  );
  assert.equal(
    resolveFocusTarget({
      windowFocused: false,
      activeViewVisible: true,
      hasActiveView: true,
      preferActiveView: true,
      activeViewFocused: false
    }),
    'active-view'
  );
  assert.equal(
    resolveFocusTarget({
      windowFocused: true,
      activeViewVisible: true,
      hasActiveView: true,
      preferActiveView: true,
      activeViewFocused: true
    }),
    'none'
  );
  assert.equal(
    resolveFocusTarget({
      windowFocused: true,
      activeViewVisible: true,
      hasActiveView: true,
      shellFocused: false,
      activeViewFocused: false
    }),
    'active-view'
  );
  assert.equal(
    resolveFocusTarget({
      windowFocused: true,
      activeViewVisible: true,
      hasActiveView: true,
      shellFocused: true,
      activeViewFocused: false
    }),
    'none'
  );
});

test('matchAppShortcut handles keyDown guard, fullscreen, tab cycling, and alt shortcuts', () => {
  assert.equal(matchAppShortcut(null), null);
  assert.equal(matchAppShortcut({ type: 'keyUp', key: 'F11' }), null);

  assert.equal(matchAppShortcut({ type: 'keyDown', key: 'F11' }), 'toggle-fullscreen');
  assert.equal(matchAppShortcut({ type: 'keyDown', code: 'F11' }), 'toggle-fullscreen');

  assert.equal(matchAppShortcut({ type: 'keyDown', key: 'Tab', control: true }), 'next-account');
  assert.equal(matchAppShortcut({ type: 'keyDown', key: 'Tab', control: true, shift: true }), 'previous-account');
  assert.equal(matchAppShortcut({ type: 'keyDown', key: 'ISO_Left_Tab', control: true, shift: true }), 'previous-account');
  assert.equal(matchAppShortcut({ type: 'keyDown', code: 'Tab', control: true, alt: true }), null);
  assert.equal(matchAppShortcut({ type: 'keyDown', code: 'Tab', control: true, meta: true }), null);

  assert.equal(matchAppShortcut({ type: 'keyDown', key: 'l', alt: true }), 'limit-switch');
  assert.equal(matchAppShortcut({ type: 'keyDown', key: 'L', alt: true }), 'limit-switch');
  assert.equal(matchAppShortcut({ type: 'keyDown', key: 'b', alt: true }), 'toggle-sidebar');
  assert.equal(matchAppShortcut({ type: 'keyDown', key: 'B', alt: true }), 'toggle-sidebar');

  for (let i = 0; i < PROVIDER_SHORTCUT_ORDER.length; i += 1) {
    assert.equal(
      matchAppShortcut({ type: 'keyDown', key: String(i + 1), alt: true }),
      `provider-${PROVIDER_SHORTCUT_ORDER[i]}`
    );
  }

  assert.equal(matchAppShortcut({ type: 'keyDown', key: '7', alt: true }), null);
  assert.equal(matchAppShortcut({ type: 'keyDown', key: '1', alt: true, control: true }), null);
  assert.equal(matchAppShortcut({ type: 'keyDown', key: 'a' }), null);
});
