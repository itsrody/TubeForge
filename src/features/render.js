/**
 * Render policy - CSS-only cost removal.
 *
 * One stylesheet carries every switch. The player subtree is the one excluded
 * surface: YouTube's control animations, scrubber transitions and caption
 * shadows are interaction feedback, not decoration, and breaking them makes
 * the script feel broken without buying measurable CPU.
 *
 * `content-visibility:auto` is the modern Firefox win here: off-screen feed
 * cards and comment threads skip layout and paint until they approach the
 * viewport, while `contain-intrinsic-size` keeps the scrollbar stable. It is
 * not applied to the player or to the watch page's primary column.
 */
import { StyleSheet } from "../shared/dom.js";
import { RENDER_STYLE_ID } from "../shared/contract.js";
import { Scope } from "../shared/runtime.js";

const PLAYER = ".html5-video-player";

const OFFSCREEN_ROWS = [
  "ytd-rich-item-renderer",
  "ytd-rich-section-renderer",
  "ytd-video-renderer",
  "ytd-compact-video-renderer",
  "ytd-playlist-video-renderer",
  "ytd-reel-item-renderer",
  "ytd-grid-video-renderer",
  "ytd-shelf-renderer",
  "ytd-horizontal-card-list-renderer"
];

const OFFSCREEN_ROWS_CSS = `
  ${OFFSCREEN_ROWS.join(",\n  ")} {
    content-visibility: auto !important;
    contain-intrinsic-size: auto 320px;
  }
  ytd-comment-thread-renderer,
  ytd-comment-renderer {
    content-visibility: auto !important;
    contain-intrinsic-size: auto 140px;
  }
`;

function cssFor(config) {
  let css = "html{scroll-behavior:auto!important}";
  const ui = `ytd-app *:not(${PLAYER}):not(${PLAYER} *)`;

  if (config["render.motion"]) {
    // Duration, not `animation:none`: YouTube components that wait for
    // animationend/transitionend still receive their event, just on the next
    // frame. A `none` rule strands those state machines.
    css += `
      ${ui} {
        animation-duration: 1ms !important;
        animation-delay: 0s !important;
        animation-iteration-count: 1 !important;
        transition-duration: 1ms !important;
        transition-delay: 0s !important;
      }
    `;
  }
  if (config["render.blur"]) {
    css += `
      ${ui} {
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
      }
    `;
  }
  if (config["render.shadows"]) {
    css += `
      ${ui} {
        box-shadow: none !important;
        text-shadow: none !important;
      }
    `;
  }
  if (config["render.lazy"]) {
    css += OFFSCREEN_ROWS_CSS;
  }
  return css;
}

export class RenderPolicy {
  #scope = new Scope();
  #sheet = new StyleSheet(RENDER_STYLE_ID, { signal: this.#scope.signal });

  start() {}

  apply(config) {
    this.#sheet.set(cssFor(config));
  }

  dispose() {
    this.#scope.dispose();
    this.#sheet.remove();
  }
}
