/**
 * The one contract for everything machine-facing.
 *
 * Hosts, storage key, debug vocabulary and the settings schema live here so a
 * feature never invents its own copy. The settings panel derives its controls
 * from SETTINGS, the store derives admission and defaults from SETTINGS, and
 * the build's banner is the only place the manager-facing name is written twice
 * (the check gate pins both copies together).
 */

/** Build-time constant, injected by esbuild. The `typeof` guard keeps the
 *  isolated Node import smoke honest without a global shim. */
export const VERSION =
  typeof __TF_VERSION__ === "string" ? __TF_VERSION__ : "0.0.0-check";

export const SCRIPT_NAME = "TubeForge";
export const CONFIG_KEY = "tubeforge:config:v1";
export const RENDER_STYLE_ID = "tubeforge-render";
export const NATIVE_STYLE_ID = "tubeforge-native";
export const PANEL_HOST_ID = "tubeforge-panel";
export const DEBUG_HASH = "#tf-debug";

/**
 * The browser gate serves a local fixture, but the production guard must still
 * behave like a YouTube-only script. `tf-fixture=1` is an explicit local test
 * seam: an origin is only admitted when it is loopback AND the page asked for
 * the fixture. No ordinary localhost page can trip it by accident.
 */
export const FIXTURE_PARAM = "tf-fixture";

/** YouTube-owned host suffixes. `youtube-nocookie.com` embeds are real player
 *  documents too. Deliberately not `youtu.be` (a redirector with no player). */
const TARGET_SUFFIXES = ["youtube.com", "youtube-nocookie.com"];

export function isYouTubeHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  for (const suffix of TARGET_SUFFIXES) {
    if (host === suffix || host.endsWith("." + suffix)) return true;
  }
  return false;
}

export function isLoopbackHost(hostname) {
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]";
}

export function isTargetPage(locationLike = location) {
  if (isYouTubeHost(locationLike.hostname)) return true;
  if (!isLoopbackHost(locationLike.hostname)) return false;
  try {
    return new URLSearchParams(locationLike.search).has(FIXTURE_PARAM);
  } catch {
    return false;
  }
}

/**
 * Settings schema. `path` is the persisted key (flat on purpose: one storage
 * document, no nested merge semantics to re-learn at every write). `group`
 * and `label` are the settings panel's source table; adding a setting is one
 * row here.
 *
 * Defaults are deliberately conservative for a performance script:
 *   - codec steering ON: Firefox's software VP9/AV1 decode is the dominant
 *     page-level CPU cost on YouTube; H.264 is usually hardware-assisted.
 *   - render-cost cuts ON: CSS-only, no player logic changes.
 *   - scheduler tamer OFF: it changes page timing globally and is an explicit
 *     opt-in, not a surprise on first install.
 *   - quality cap OFF: forcing a ceiling is a preference, not a universal win.
 */
export const SETTINGS = [
  {
    path: "codec.h264",
    type: "boolean",
    default: true,
    group: "Playback",
    label: "Prefer H.264",
    hint: "Block VP8/VP9/AV1 in MediaSource when H.264 is available. Usually caps YouTube at 1080p, but avoids software decode."
  },
  {
    path: "codec.fps30",
    type: "boolean",
    default: false,
    group: "Playback",
    label: "Cap 30 fps streams",
    hint: "Reject MSE types advertising framerate above 30."
  },
  {
    path: "render.motion",
    type: "boolean",
    default: true,
    group: "Rendering",
    label: "Reduce UI motion",
    hint: "Collapse non-player animations and transitions and force instant scrolling."
  },
  {
    path: "render.blur",
    type: "boolean",
    default: true,
    group: "Rendering",
    label: "Remove blur surfaces",
    hint: "Drop backdrop-filter compositing outside the player."
  },
  {
    path: "render.shadows",
    type: "boolean",
    default: true,
    group: "Rendering",
    label: "Remove shadows",
    hint: "Flat UI paint; no box-shadow/text-shadow outside the player."
  },
  {
    path: "render.lazy",
    type: "boolean",
    default: true,
    group: "Rendering",
    label: "Skip off-screen layout",
    hint: "Apply content-visibility:auto to feed rows and comments so Firefox can skip their layout/paint until near the viewport."
  },
  {
    path: "tamer.enabled",
    type: "boolean",
    default: false,
    group: "Advanced",
    label: "Render-aware scheduler tamer",
    hint: "Opt-in Web CPU Tamer-style deferral of page timers. Can change animation/player timing; leave off if unsure."
  },
  {
    path: "tamer.timers",
    type: "boolean",
    default: true,
    group: "Advanced",
    label: "Tame timers",
    hint: "Defer setTimeout/setInterval callbacks past the current rendering turn while the tamer is enabled."
  },
  {
    path: "tamer.raf",
    type: "boolean",
    default: false,
    group: "Advanced",
    label: "Tame animation frames",
    hint: "Defer requestAnimationFrame callbacks. Most invasive mode; only enable if you measured a win."
  },
  {
    path: "native.enabled",
    type: "boolean",
    default: false,
    group: "Advanced",
    label: "Firefox-native standards",
    hint: "Prefer standard scrollbars, focus rings, selection colors, media attributes and lazy loading over YouTube's custom substitutes. Off by default."
  },
  {
    path: "native.scrollbars",
    type: "boolean",
    default: true,
    group: "Advanced",
    label: "Native scrollbars",
    hint: "Restore the browser's scrollbar width and colors and document overscroll instead of custom paint."
  },
  {
    path: "native.controls",
    type: "boolean",
    default: true,
    group: "Advanced",
    label: "Native controls & focus",
    hint: "Restore native form widgets, :focus-visible rings, ::selection colors and system colors in forced-colors mode."
  },
  {
    path: "native.media",
    type: "boolean",
    default: true,
    group: "Advanced",
    label: "Native media surface",
    hint: "Remove disablepictureinpicture, disableremoteplayback and controlslist so Firefox owns PiP and remote playback."
  },
  {
    path: "native.loading",
    type: "boolean",
    default: true,
    group: "Advanced",
    label: "Standard loading & motion",
    hint: "Mark off-player images loading=lazy/decoding=async and honor prefers-reduced-motion with standard CSS."
  },
  {
    path: "player.maxQuality",
    type: "enum",
    values: ["auto", "720p", "1080p", "1440p", "2160p"],
    default: "auto",
    group: "Playback",
    label: "Maximum quality",
    hint: "Ask the YouTube player for a quality ceiling. Auto leaves the player alone."
  },
  {
    path: "player.pauseHidden",
    type: "boolean",
    default: false,
    group: "Playback",
    label: "Pause when tab hidden",
    hint: "Pause playing videos when the document becomes hidden. Firefox may already do this; opt in per device."
  },
  {
    path: "panel.button",
    type: "boolean",
    default: true,
    group: "Advanced",
    label: "Show settings launcher",
    hint: "Small gear in the lower-left corner. The Violentmonkey menu command can still toggle the panel while this is off."
  }
];

/** Three top-level tabs; every schema row names one of these groups. */
export const GROUPS = ["Playback", "Rendering", "Advanced"];

export function settingByPath(path) {
  return SETTINGS.find((row) => row.path === path) || null;
}

export function isAdmittedValue(row, value) {
  if (row.type === "boolean") return typeof value === "boolean";
  if (row.type === "enum") return typeof value === "string" && row.values.includes(value);
  return false;
}

export function defaultConfig() {
  const out = Object.create(null);
  for (const row of SETTINGS) out[row.path] = row.default;
  return out;
}

/** Quality names are the player's own vocabulary, not resolution numbers. */
export const QUALITY_CODES = {
  "720p": "hd720",
  "1080p": "hd1080",
  "1440p": "hd1440",
  "2160p": "hd2160"
};
