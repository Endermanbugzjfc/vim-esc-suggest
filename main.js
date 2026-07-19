'use strict';

// Standalone port of the Templater workaround from:
// https://forum.obsidian.md/t/let-vim-insert-mode-escape-esc-to-normal-mode-even-if-suggestion-dropdown-open/35414/21
//
// How it works: each editor suggestion popup (link/tag/property autocomplete)
// owns a keymap Scope whose plain-Esc handler returns a value that stops the
// keydown from propagating. By wrapping that handler in `void`, the event is
// still handled (popup closes) but propagates onward to CodeMirror's Vim
// keymap, so a single Esc also drops you back into Normal mode.
// Shift+Esc is registered with the ORIGINAL handler, i.e. "close the popup
// but stay in insert mode", matching post #21 in the thread.

const { Plugin } = require('obsidian');

// `modifiers` has been observed both as a string ('' / 'Shift') and as an
// array across versions, so handle both shapes.
const isPlainEsc = (k) =>
  k.key === 'Escape' &&
  (k.modifiers == null ||
    k.modifiers === '' ||
    (Array.isArray(k.modifiers) && k.modifiers.length === 0));

const isShiftEsc = (k) =>
  k.key === 'Escape' &&
  (k.modifiers === 'Shift' ||
    (Array.isArray(k.modifiers) &&
      k.modifiers.length === 1 &&
      k.modifiers[0] === 'Shift'));

module.exports = class VimEscSuggestPlugin extends Plugin {
  onload() {
    this.patches = [];

    // editorSuggest is populated during workspace init; patch once the
    // layout is ready so all built-in suggesters are registered.
    this.app.workspace.onLayoutReady(() => this.patchAll());

    // Manual re-apply, in case another plugin registers an EditorSuggest
    // after startup. Already-patched scopes are skipped, so this is safe
    // to run repeatedly.
    this.addCommand({
      id: 'reapply',
      name: 'Re-apply Esc patch to suggestion popups',
      callback: () => this.patchAll(),
    });
  }

  patchAll() {
    const suggests = this.app.workspace.editorSuggest?.suggests;
    if (!Array.isArray(suggests)) {
      console.warn(
        '[vim-esc-suggest] app.workspace.editorSuggest.suggests not found — Obsidian internals may have changed; plugin is inert.'
      );
      return;
    }

    for (const suggest of suggests) {
      const scope = suggest?.scope;
      if (!scope || !Array.isArray(scope.keys)) continue;

      // Don't double-wrap a scope we've already patched.
      if (this.patches.some((p) => p.scope === scope)) continue;

      const escKey = scope.keys.find(isPlainEsc);
      if (!escKey || typeof escKey.func !== 'function') continue;

      const oldFunc = escKey.func;
      // `void` discards the return value: the popup still closes, but the
      // keydown now propagates to the Vim handler → back to Normal mode.
      escKey.func = (...args) => void oldFunc(...args);

      const patch = { scope, escKey, oldFunc, shiftHandler: null };

      // Shift+Esc = original behavior (close popup only), unless something
      // already claimed that binding.
      if (!scope.keys.some(isShiftEsc)) {
        patch.shiftHandler = scope.register(['Shift'], 'Escape', (...args) =>
          oldFunc(...args)
        );
      }

      this.patches.push(patch);
    }

    console.log(
      `[vim-esc-suggest] active on ${this.patches.length} suggestion scope(s).`
    );
  }

  onunload() {
    // Restore everything so disabling the plugin fully reverts behavior.
    for (const { scope, escKey, oldFunc, shiftHandler } of this.patches) {
      escKey.func = oldFunc;
      if (shiftHandler) scope.unregister(shiftHandler);
    }
    this.patches = [];
  }
};
