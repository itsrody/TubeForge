/**
 * Native standards - an opt-in preference for the platform's own primitives.
 *
 * YouTube ships custom paint and custom attributes where Firefox already has a
 * standards-native behaviour: scrollbars, focus rings, selection colors, form
 * widgets, media attributes, image loading and reduced-motion. This feature
 * switches those surfaces back to the platform without intercepting a page
 * event, so every change is either a stylesheet rule or a reversible attribute.
 *
 * Scope is deliberately narrow:
 *   - CSS rules never enter the player subtree; the player's controls are
 *     interaction feedback, not decoration.
 *   - Attribute edits cover only standard media/lazy-loading attributes. The
 *     previous value is recorded and restored only while our write is still
 *     the current one, so a later page write always wins.
 *   - `disablepictureinpicture`, `disableremoteplayback` and `controlslist`
 *     are removed from videos. `controls` is never added: YouTube's custom
 *     controls stay in charge; this only stops suppressing native media
 *     affordances.
 *
 * Context-menu and keyboard-shortcut restoration are intentionally absent:
 * they require event interception, which is outside this feature's CSS +
 * attribute contract.
 */
import { NATIVE_STYLE_ID } from "../shared/contract.js";
import { StyleSheet } from "../shared/dom.js";
import { Scope } from "../shared/runtime.js";

const PLAYER = ".html5-video-player";

const MEDIA_ATTRS = new Set([
  "disablepictureinpicture",
  "disableremoteplayback",
  "controlslist"
]);

const LOADING_VALUES = {
  loading: "lazy",
  decoding: "async"
};

const LOADING_ATTRS = new Set(Object.keys(LOADING_VALUES));

function uiSelector() {
  return `ytd-app *:not(${PLAYER}):not(${PLAYER} *)`;
}

function cssFor(config) {
  if (!config["native.enabled"]) return "";
  const ui = uiSelector();
  let css = "";

  if (config["native.scrollbars"]) {
    css += `
      html,
      body,
      ytd-app,
      ${ui} {
        scrollbar-width: auto !important;
        scrollbar-color: auto !important;
      }
      html {
        overscroll-behavior: auto !important;
      }
    `;
  }

  if (config["native.controls"]) {
    css += `
      ${ui}:focus-visible {
        outline: 2px solid Highlight !important;
        outline-offset: 2px !important;
      }
      ${ui}::selection {
        background-color: Highlight !important;
        color: HighlightText !important;
      }
      input[type="checkbox"]:not(${PLAYER} *),
      input[type="radio"]:not(${PLAYER} *),
      input[type="range"]:not(${PLAYER} *),
      select:not(${PLAYER} *),
      progress:not(${PLAYER} *),
      meter:not(${PLAYER} *) {
        appearance: auto !important;
        accent-color: auto !important;
      }
      @media (forced-colors: active) {
        ${ui} {
          forced-color-adjust: auto !important;
        }
      }
    `;
  }

  if (config["native.loading"]) {
    css += `
      @media (prefers-reduced-motion: reduce) {
        ${ui} {
          animation-duration: 1ms !important;
          animation-delay: 0s !important;
          animation-iteration-count: 1 !important;
          transition-duration: 1ms !important;
          transition-delay: 0s !important;
          scroll-behavior: auto !important;
        }
      }
    `;
  }

  return css;
}

export class NativePolicy {
  #scope = new Scope();
  #sheet = new StyleSheet(NATIVE_STYLE_ID, { signal: this.#scope.signal });
  #config = {
    "native.enabled": false,
    "native.scrollbars": true,
    "native.controls": true,
    "native.media": true,
    "native.loading": true
  };
  #observer = null;
  #records = new WeakMap();
  #refs = new Set();

  start() {
    this.#sync();
  }

  apply(config) {
    this.#config = config;
    this.#sync();
  }

  #sync() {
    if (!this.#config["native.enabled"]) {
      this.#restore(MEDIA_ATTRS);
      this.#restore(LOADING_ATTRS);
      this.#stopObserving();
      this.#sheet.remove();
      return;
    }

    const css = cssFor(this.#config);
    if (css) this.#sheet.set(css);
    else this.#sheet.remove();

    if (!this.#config["native.media"]) this.#restore(MEDIA_ATTRS);
    if (!this.#config["native.loading"]) this.#restore(LOADING_ATTRS);

    if (!this.#config["native.media"] && !this.#config["native.loading"]) {
      this.#stopObserving();
      return;
    }

    this.#observe();
    this.#scan(document);
  }

  #observe() {
    if (this.#observer) return;
    const target = document.documentElement || document;
    if (!target) return;
    this.#observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === "attributes") {
          this.#scan(mutation.target);
          continue;
        }
        for (const node of mutation.addedNodes) this.#scan(node);
      }
    });
    this.#observer.observe(target, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [...MEDIA_ATTRS, ...LOADING_ATTRS]
    });
  }

  #stopObserving() {
    this.#observer?.disconnect();
    this.#observer = null;
  }

  #scan(root) {
    if (!this.#config["native.enabled"] || !root) return;
    if (this.#config["native.media"]) this.#each(root, "video", (el) => this.#tameMedia(el));
    if (this.#config["native.loading"]) this.#each(root, "img", (el) => this.#lazyLoad(el));
  }

  #each(root, selector, fn) {
    if (root.nodeType === 1 && root.matches(selector)) fn(root);
    if (typeof root.querySelectorAll !== "function") return;
    for (const el of root.querySelectorAll(selector)) fn(el);
  }

  #tameMedia(el) {
    for (const attr of MEDIA_ATTRS) this.#removeAttribute(el, attr);
  }

  #lazyLoad(el) {
    if (el.closest?.(PLAYER)) return;
    for (const attr of LOADING_ATTRS) this.#setAttribute(el, attr, LOADING_VALUES[attr]);
  }

  #track(el, attr) {
    let attrs = this.#records.get(el);
    if (!attrs) {
      attrs = new Map();
      this.#records.set(el, attrs);
      this.#refs.add(new WeakRef(el));
    }
    let record = attrs.get(attr);
    if (!record) {
      record = { original: el.getAttribute(attr), applied: undefined };
      attrs.set(attr, record);
    }
    return record;
  }

  #setAttribute(el, attr, value) {
    if (el.hasAttribute(attr)) return;
    this.#track(el, attr).applied = value;
    el.setAttribute(attr, value);
  }

  #removeAttribute(el, attr) {
    if (!el.hasAttribute(attr)) return;
    this.#track(el, attr).applied = null;
    el.removeAttribute(attr);
  }

  #restore(which) {
    for (const ref of this.#refs) {
      const el = ref.deref();
      const attrs = el ? this.#records.get(el) : null;
      if (!attrs) {
        this.#refs.delete(ref);
        continue;
      }
      for (const [attr, record] of attrs) {
        if (!which.has(attr)) continue;
        if (el.getAttribute(attr) === record.applied) {
          if (record.original === null) el.removeAttribute(attr);
          else el.setAttribute(attr, record.original);
        }
        attrs.delete(attr);
      }
      if (attrs.size === 0) {
        this.#records.delete(el);
        this.#refs.delete(ref);
      }
    }
  }

  dispose() {
    this.#stopObserving();
    this.#restore(MEDIA_ATTRS);
    this.#restore(LOADING_ATTRS);
    this.#scope.dispose();
    this.#sheet.remove();
  }
}
