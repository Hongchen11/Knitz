// @ts-check
'use strict';

/**
 * Independent helper window for background AI interruptions (CAPTCHAs, Cloudflare Turnstile,
 * 2FA challenges, sign-in prompts) and manual "Open helper window" inspection.
 *
 * Instead of opening a second browser tab (which loses in-memory challenge tokens tied to the
 * original `webContents`), this manager temporarily reparents the exact background `WebContentsView`
 * from `mainWindow.contentView` into a focused popup `BrowserWindow` and moves it right back
 * (hidden) as soon as the challenge clears or the user closes the popup.
 */

class InterruptionWindowManager {
  /**
   * @param {{
   *   getMainWindow: () => any,
   *   createPopupWindow: (opts: { title: string, width: number, height: number }) => any,
   *   onRestoreView?: (info: { viewKey: string, view: any }) => void,
   *   onSettled?: (info: { viewKey: string, providerId: string, accountId: string, reason: 'cleared' | 'closed' }) => void,
   *   onStateChange?: (state: Record<string, any>) => void
   * }} opts
   */
  constructor({ getMainWindow, createPopupWindow, onRestoreView, onSettled, onStateChange }) {
    this.getMainWindow = getMainWindow;
    this.createPopupWindow = createPopupWindow;
    this.onRestoreView = onRestoreView || null;
    this.onSettled = onSettled || null;
    this.onStateChange = onStateChange || null;
    /** @type {{
     *   viewKey: string,
     *   view: any,
     *   popupWin: any,
     *   providerId: string,
     *   providerName: string,
     *   accountId: string,
     *   accountLabel: string,
     *   kind: string,
     *   restoring: boolean
     * } | null} */
    this.active = null;
  }

  getState() {
    if (!this.active) return { active: false };
    return {
      active: true,
      viewKey: this.active.viewKey,
      providerId: this.active.providerId,
      providerName: this.active.providerName,
      accountId: this.active.accountId,
      accountLabel: this.active.accountLabel,
      kind: this.active.kind
    };
  }

  /**
   * Check whether a specific `viewKey` is currently reparented inside the helper popup window.
   * @param {string} viewKey
   * @returns {boolean}
   */
  isReparented(viewKey) {
    return Boolean(this.active && this.active.viewKey === viewKey);
  }

  /**
   * Reparent `view` into an independent, focused helper popup window.
   * @param {{
   *   viewKey: string,
   *   view: any,
   *   providerId: string,
   *   providerName?: string,
   *   accountId: string,
   *   accountLabel?: string,
   *   kind?: 'captcha' | 'login' | '2fa' | 'helper'
   * }} req
   */
  openForView(req) {
    if (!req || !req.view || !req.viewKey) return this.getState();
    const wc = req.view.webContents;
    if (!wc || (typeof wc.isDestroyed === 'function' && wc.isDestroyed())) {
      return this.getState();
    }

    const kind = req.kind || 'helper';
    const providerName = req.providerName || req.providerId || 'AI';
    const accountLabel = req.accountLabel || '';
    const titlePrefix = kind === 'captcha'
      ? 'Complete security check'
      : kind === 'login' || kind === '2fa'
        ? 'Sign in required'
        : 'Helper window';
    const title = accountLabel
      ? `${titlePrefix} — ${providerName} (${accountLabel})`
      : `${titlePrefix} — ${providerName}`;

    // Already open for this exact view: just update title and focus it
    if (this.active && this.active.viewKey === req.viewKey) {
      this.active.kind = kind;
      try {
        if (this.active.popupWin && !this.active.popupWin.isDestroyed()) {
          if (typeof this.active.popupWin.setTitle === 'function') {
            this.active.popupWin.setTitle(title);
          }
          if (typeof this.active.popupWin.focus === 'function') {
            this.active.popupWin.focus();
          }
        }
      } catch (_) {}
      this._emit();
      return this.getState();
    }

    // If open for another view, restore that one cleanly first
    if (this.active) {
      this._restoreActive('closed');
    }

    const mainWin = this.getMainWindow();
    try {
      if (mainWin && !mainWin.isDestroyed() && mainWin.contentView) {
        mainWin.contentView.removeChildView(req.view);
      }
    } catch (_) {}

    const width = 620;
    const height = 740;
    const popupWin = this.createPopupWindow({ title, width, height });

    const syncBounds = () => {
      try {
        if (!popupWin || popupWin.isDestroyed()) return;
        const b = typeof popupWin.getContentBounds === 'function'
          ? popupWin.getContentBounds()
          : { width, height };
        req.view.setBounds({
          x: 0,
          y: 0,
          width: Math.max(200, Number(b.width) || width),
          height: Math.max(200, Number(b.height) || height)
        });
        req.view.setVisible(true);
      } catch (_) {}
    };

    try {
      popupWin.contentView.addChildView(req.view);
      syncBounds();
      if (typeof wc.focus === 'function') wc.focus();
    } catch (_) {}

    const sessionRecord = {
      viewKey: req.viewKey,
      view: req.view,
      popupWin,
      providerId: req.providerId,
      providerName,
      accountId: req.accountId,
      accountLabel,
      kind,
      restoring: false
    };
    this.active = sessionRecord;

    if (typeof popupWin.on === 'function') {
      popupWin.on('resize', syncBounds);
      // Detach the WebContentsView BEFORE the popup BrowserWindow finishes closing so Electron
      // never destroys the shared WebContentsView along with the popup.
      popupWin.on('close', () => {
        if (this.active === sessionRecord && !sessionRecord.restoring) {
          this._restoreActive('closed', { fromPopupCloseEvent: true });
        }
      });
    }

    this._emit();
    return this.getState();
  }

  /**
   * Called automatically when `preload-ai` reports that a CAPTCHA or login gate has cleared.
   * Only auto-closes popups that were opened for an interruption (`captcha`, `login`, `2fa`),
   * leaving user-opened `helper` windows open until the user closes them.
   * @param {string} viewKey
   * @param {{ force?: boolean }} [opts]
   */
  resolveForView(viewKey, { force = false } = {}) {
    if (!this.active || this.active.viewKey !== viewKey) return false;
    if (!force && this.active.kind === 'helper') return false;
    this._restoreActive('cleared');
    return true;
  }

  closeAll() {
    if (this.active) {
      this._restoreActive('closed');
    }
  }

  /**
   * @param {'cleared' | 'closed'} reason
   * @param {{ fromPopupCloseEvent?: boolean }} [opts]
   */
  _restoreActive(reason, { fromPopupCloseEvent = false } = {}) {
    const cur = this.active;
    if (!cur || cur.restoring) return;
    cur.restoring = true;
    this.active = null;

    try {
      if (cur.popupWin && !cur.popupWin.isDestroyed() && cur.popupWin.contentView) {
        cur.popupWin.contentView.removeChildView(cur.view);
      }
    } catch (_) {}

    const mainWin = this.getMainWindow();
    try {
      const wc = cur.view && cur.view.webContents;
      const alive = wc && (typeof wc.isDestroyed !== 'function' || !wc.isDestroyed());
      if (alive && mainWin && !mainWin.isDestroyed() && mainWin.contentView) {
        mainWin.contentView.addChildView(cur.view);
        cur.view.setVisible(false);
        if (this.onRestoreView) {
          this.onRestoreView({ viewKey: cur.viewKey, view: cur.view });
        }
      }
    } catch (_) {}

    if (!fromPopupCloseEvent) {
      try {
        if (cur.popupWin && !cur.popupWin.isDestroyed()) {
          cur.popupWin.close();
        }
      } catch (_) {}
    }

    this._emit();
    if (this.onSettled) {
      this.onSettled({
        viewKey: cur.viewKey,
        providerId: cur.providerId,
        accountId: cur.accountId,
        reason
      });
    }
  }

  _emit() {
    if (this.onStateChange) {
      this.onStateChange(this.getState());
    }
  }
}

module.exports = {
  InterruptionWindowManager
};
