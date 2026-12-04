/**
 * Gate 5 - behavior in real Firefox.
 *
 * One browser session, one fixture document per probe group. The bundle is the
 * real dist artifact from the bundle gate; the page is a local YouTube-shaped
 * shell, not a live-site snapshot. Every row is a user-visible contract:
 * codec steering, render-cost CSS, schema-backed settings, panel and menu-
 * command interaction, player preference application, opt-in scheduler taming,
 * and exact teardown.
 *
 * Assertions run through `session.probe()`, an eval installed in the page
 * realm. WebDriver's own script context sees Xray wrappers around MediaSource
 * and the timer functions, so testing through it would report the browser's
 * native objects rather than the page objects TubeForge actually patches.
 */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { BrowserSession, sleep } from "../lib/driver.mjs";
import { parseUserScriptHeader } from "../lib/gm-realm.mjs";
import { fixtureUrl } from "../lib/fixture.mjs";

const HERE = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BUNDLE = join(HERE, "dist", "tubeforge.user.js");
const PACKAGE_VERSION = JSON.parse(readFileSync(join(HERE, "package.json"), "utf8")).version;

function pass(name, note) {
  return { name, status: "pass", note, ms: null };
}

function fail(name, note) {
  return { name, status: "fail", note: note?.slice?.(0, 220) ?? null, ms: null };
}

async function check(name, fn) {
  try {
    const result = await fn();
    if (result?.ok === false) return fail(name, result.note);
    return pass(name, result?.note);
  } catch (err) {
    return fail(name, String(err.message ?? err).split("\n")[0]);
  }
}

const SAVE_NATIVES = `(() => {
  window.__tfNatives = {
    its: MediaSource.isTypeSupported,
    setTimeout: window.setTimeout,
    clearTimeout: window.clearTimeout,
    setInterval: window.setInterval,
    clearInterval: window.clearInterval,
    raf: window.requestAnimationFrame,
    caf: window.cancelAnimationFrame
  };
  return true;
})()`;

/**
 * The fixture is a plain page, so there is no Violentmonkey wrapper to provide
 * the granted menu APIs. `installGMRealm` from `lib/gm-realm.mjs` builds the
 * page-realm surface from the bundle's own @grant lines; the browser cases
 * invoke the recorded command exactly as the popup would.
 */
export async function run() {
  const start = Date.now();
  const bundle = readFileSync(BUNDLE, "utf8");
  const header = parseUserScriptHeader(bundle);
  const session = await BrowserSession.launch();
  const rows = [];

  try {
    await session.startFixtureServer();
    await session.navigate(fixtureUrl(session.baseUrl));
    await session.installProbe();
    await session.probe(SAVE_NATIVES);
    await session.injectGMRealm({ version: PACKAGE_VERSION, grants: header.grants, header });
    await session.injectBundle(bundle);
    await session.waitForProbe("Boolean(window.TubeForge)");

    rows.push(await check("GM realm installs exactly the granted surface", async () => {
      const state = await session.probe(`(() => ({
        surface: window.__gmTest.surface(),
        grants: window.__gmTest.grants(),
        skipped: window.__gmTest.skipped(),
        storage: typeof window.GM_getValue
      }))()`);
      const expected = [...header.grants, "GM_info"].sort();
      const missing = expected.filter((api) => !state.surface.includes(api));
      const extra = state.surface.filter((api) => !expected.includes(api));
      if (missing.length || extra.length) {
        return { ok: false, note: `surface missing [${missing}] extra [${extra}]` };
      }
      if (state.skipped.length) return { ok: false, note: `unsupported grants: ${state.skipped.join(", ")}` };
      if (state.storage !== "undefined") return { ok: false, note: "ungranted GM_getValue was exposed" };
      return { note: `${state.surface.length} names from ${state.grants.length} grants; ungranted APIs inert` };
    }));

    rows.push(await check("boot leaves no page errors behind", async () => {
      const state = await session.probe(`(() => ({
        errors: [...(window.__tfErrors ?? [])],
        consoleErrors: [...(window.__tfConsole ?? [])]
      }))()`);
      const errors = [...state.errors, ...state.consoleErrors];
      if (errors.length) return { ok: false, note: errors.join(" | ") };
      return { note: "no uncaught errors or console.error during boot" };
    }));

    rows.push(await check("boot exposes a frozen TubeForge handle", async () => {
      const state = await session.probe(`(() => {
        const api = window.TubeForge;
        const its = MediaSource.isTypeSupported;
        return {
          version: api.version,
          vp8: its('video/webm; codecs="vp8"'),
          vp9: its('video/webm; codecs="vp9"'),
          av1: its('video/mp4; codecs="av01.0.05M.08"'),
          h264: its('video/mp4; codecs="avc1.42E01E"'),
          h264Native: window.__tfNatives.its.call(MediaSource, 'video/mp4; codecs="avc1.42E01E"'),
          configRows: Object.keys(api.config).length,
          style: Boolean(document.getElementById("tubeforge-render")),
          panel: Boolean(document.getElementById("tubeforge-panel"))
        };
      })()`);
      if (state.version !== PACKAGE_VERSION) return { ok: false, note: `version ${state.version} != package ${PACKAGE_VERSION}` };
      if (state.vp8 || state.vp9 || state.av1) return { ok: false, note: `codec predicate still admits ${state.vp9 ? "vp9 " : ""}${state.av1 ? "av1" : ""}`.trim() };
      if (state.h264 !== state.h264Native) return { ok: false, note: "H.264 admission diverged from the native predicate" };
      if (!state.style || !state.panel) return { ok: false, note: "render sheet or settings panel did not mount" };
      return { note: `${state.configRows} settings, H.264 native=${state.h264Native}` };
    }));

    rows.push(await check("30 fps cap rejects >30 and leaves native answers alone", async () => {
      await session.probe("window.TubeForge.set('codec.fps30', true); true");
      const fps = await session.probe(`(() => {
        const its = MediaSource.isTypeSupported;
        return {
          high: its('video/mp4; codecs="avc1.42E01E"; framerate=60'),
          low: its('video/mp4; codecs="avc1.42E01E"; framerate=24'),
          lowNative: window.__tfNatives.its.call(MediaSource, 'video/mp4; codecs="avc1.42E01E"; framerate=24')
        };
      })()`);
      await session.probe("window.TubeForge.set('codec.fps30', false); true");
      if (fps.high !== false) return { ok: false, note: "60 fps type was still admitted" };
      if (fps.low !== fps.lowNative) return { ok: false, note: "24 fps type diverged from native" };
      return { note: "60 rejected, 24 matches native" };
    }));

    rows.push(await check("render sheet carries motion/blur/shadow/lazy cuts", async () => {
      const css = await session.probe(`document.getElementById("tubeforge-render")?.textContent ?? ""`);
      const probes = {
        motion: css.includes("animation-duration: 1ms"),
        blur: css.includes("backdrop-filter: none"),
        shadow: css.includes("box-shadow: none"),
        lazy: css.includes("content-visibility: auto"),
        playerExcluded: css.includes(":not(.html5-video-player)")
      };
      const missing = Object.entries(probes).filter(([, ok]) => !ok).map(([key]) => key);
      return missing.length ? { ok: false, note: `missing: ${missing.join(", ")}` } : { note: "four switches present, player excluded" };
    }));

    rows.push(await check("settings persist and reject unadmitted values", async () => {
      const state = await session.probe(`(() => {
        const api = window.TubeForge;
        const applied = api.set("render.blur", false);
        const cssOff = document.getElementById("tubeforge-render")?.textContent ?? "";
        const persisted = JSON.parse(localStorage.getItem("tubeforge:config:v1") ?? "{}");
        const invalidValue = api.set("render.blur", "yes");
        const invalidPath = api.set("render.nope", true);
        api.set("render.blur", true);
        return {
          applied,
          blurOff: !cssOff.includes("backdrop-filter"),
          persisted: persisted["render.blur"],
          invalidValue,
          invalidPath
        };
      })()`);
      if (!state.applied) return { ok: false, note: "valid write was rejected" };
      if (!state.blurOff) return { ok: false, note: "stylesheet did not follow the setting" };
      if (state.persisted !== false) return { ok: false, note: "write did not reach localStorage" };
      if (state.invalidValue || state.invalidPath) return { ok: false, note: "invalid write was admitted" };
      return { note: "write, persist, reapply, reject" };
    }));

    rows.push(await check("panel opens, mirrors config, closes, and obeys its switch", async () => {
      const state = await session.probe(`(() => {
        const host = document.getElementById("tubeforge-panel");
        const shadow = host.shadowRoot;
        const launcher = shadow.querySelector(".tf-launcher");
        const panel = shadow.querySelector(".tf-panel");
        const checkbox = shadow.querySelector('[data-path="codec.h264"]');
        const initiallyHidden = panel.hidden;
        launcher.click();
        const opened = !panel.hidden;
        const expanded = launcher.getAttribute("aria-expanded") === "true";
        const checked = checkbox.checked;
        window.TubeForge.set("codec.h264", false);
        const unchecked = checkbox.checked === false;
        shadow.querySelector(".tf-panel-close").click();
        const closed = panel.hidden;
        window.TubeForge.set("codec.h264", true);
        window.TubeForge.set("panel.button", false);
        const launcherHidden = launcher.hidden;
        window.TubeForge.set("panel.button", true);
        return {
          initiallyHidden,
          opened,
          expanded,
          checked,
          unchecked,
          closed,
          launcherHidden,
          launcherShown: !launcher.hidden
        };
      })()`);
      const bad = Object.entries(state).filter(([, ok]) => !ok).map(([key]) => key);
      return bad.length ? { ok: false, note: `failed: ${bad.join(", ")}` } : { note: "launcher, panel, toggle, close, visibility" };
    }));

    rows.push(await check("userscript menu command toggles the panel", async () => {
      const state = await session.probe(`(() => {
        const menu = window.__gmTest?.menus?.()[0];
        const host = document.getElementById("tubeforge-panel");
        if (!menu || typeof menu.fn !== "function" || !host) return { registered: false };
        const shadow = host.shadowRoot;
        const panel = shadow.querySelector(".tf-panel");
        const launcher = shadow.querySelector(".tf-launcher");
        const api = window.TubeForge;
        api.set("panel.button", false);
        menu.fn();
        const openedWhileHidden = !panel.hidden && launcher.hidden;
        menu.fn();
        const closedWhileHidden = panel.hidden && launcher.hidden;
        api.set("panel.button", true);
        menu.fn();
        const reopened = !panel.hidden && !launcher.hidden;
        menu.fn();
        const closed = panel.hidden && !launcher.hidden;
        return {
          registered: true,
          caption: menu.title,
          openedWhileHidden,
          closedWhileHidden,
          reopened,
          closed
        };
      })()`);
      if (!state.registered) return { ok: false, note: "GM_registerMenuCommand was not called" };
      const bad = ["openedWhileHidden", "closedWhileHidden", "reopened", "closed"].filter((key) => !state[key]);
      if (bad.length) return { ok: false, note: `failed: ${bad.join(", ")}` };
      return { note: `${state.caption} toggles open/close, even with the launcher hidden` };
    }));

    rows.push(await check("panel uses a centered ink sheet with tokenized tabs", async () => {
      const state = await session.probe(`(() => {
        const host = document.getElementById("tubeforge-panel");
        const shadow = host.shadowRoot;
        const panel = shadow.querySelector(".tf-panel");
        const menu = window.__gmTest?.menus?.()[0];
        if (!panel.hidden) menu.fn();
        menu.fn();
        const tabs = [...shadow.querySelectorAll(".tf-panel-tab")];
        const sections = [...shadow.querySelectorAll(".tf-panel-section")];
        const style = getComputedStyle(panel);
        const token = getComputedStyle(host).getPropertyValue("--tf-sheet").trim();
        const firstActive = tabs[0]?.classList.contains("tf-panel-tab-active") ?? false;
        tabs[1]?.click();
        const capsule = shadow.querySelector(".tf-tab-capsule");
        const slider = shadow.querySelector('[data-path="player.maxQuality"]');
        const [firstCell, secondCell] = shadow.querySelectorAll(".tf-panel-section:not([hidden]) .tf-panel-cell");
        const firstBox = firstCell?.getBoundingClientRect();
        const secondBox = secondCell?.getBoundingClientRect();
        const optionHint = slider?.closest(".tf-options-cell")?.querySelector(".tf-panel-hint")?.textContent ?? "";
        return {
          tabCount: tabs.length === 3,
          sectionCount: sections.length === 3,
          firstActive,
          switched: tabs[1]?.getAttribute("aria-selected") === "true" && sections[1]?.hidden === false && sections[0]?.hidden === true,
          capsulePlaced: capsule?.style.width !== "" && capsule?.style.translate !== "",
          ink: style.backgroundColor === "rgb(14, 14, 16)" && style.borderTopWidth === "1px" && style.boxShadow === "none",
          token: token === "#0e0e10",
          oneColumn: Boolean(firstBox && secondBox)
            && Math.abs(firstBox.left - secondBox.left) < 1
            && secondBox.top > firstBox.top,
          slider: slider?.type === "range" && slider?.getAttribute("aria-valuetext") === "auto",
          optionHint: optionHint.includes("quality ceiling")
        };
      })()`);
      // The sheet's open fade/slide is CSS-owned; read geometry after it settles.
      await sleep(250);
      const settled = await session.probe(`(() => {
        const panel = document.getElementById("tubeforge-panel").shadowRoot.querySelector(".tf-panel");
        const rect = panel.getBoundingClientRect();
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        return {
          centered: Math.abs(rect.left + rect.width / 2 - innerWidth / 2) < 2 && Math.abs(rect.top + rect.height / 2 - innerHeight / 2) < 2,
          escapeClosed: panel.hidden,
          geometry: { rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height }, innerWidth, innerHeight }
        };
      })()`);
      const merged = { ...state, ...settled };
      const bad = Object.entries(merged).filter(([, ok]) => !ok).map(([key]) => key);
      return bad.length ? { ok: false, note: `failed: ${bad.join(", ")} ${JSON.stringify(merged.geometry ?? {})}` } : { note: "3 tabs, one column, ink tokens, centered sheet, option hint, Escape" };
    }));

    rows.push(await check("quality ceiling reaches the player stub", async () => {
      const state = await session.probe(`(() => {
        const api = window.TubeForge;
        window.__fixtureQualityCalls = [];
        api.set("player.maxQuality", "1080p");
        const at1080 = window.__fixtureQuality ?? null;
        const calls = window.__fixtureQualityCalls.slice();
        api.set("player.maxQuality", "auto");
        const callsAfterAuto = window.__fixtureQualityCalls.length;
        return { at1080, calls, callsAfterAuto };
      })()`);
      const hit = state.calls.find((call) => call.max === "hd1080");
      if (!hit) return { ok: false, note: `no hd1080 call (${JSON.stringify(state.calls)})` };
      if (state.at1080 !== "hd1080") return { ok: false, note: "player did not record the code" };
      if (state.callsAfterAuto !== state.calls.length) return { ok: false, note: "auto still pushed a quality call" };
      return { note: "hd1080 applied once; auto is a no-op" };
    }));

    rows.push(await check("tamer defers timers, cancels exactly, and restores natives", async () => {
      const installed = await session.probe(`(() => {
        const natives = window.__tfNatives;
        const before = window.setTimeout === natives.setTimeout && window.requestAnimationFrame === natives.raf;
        window.TubeForge.set("tamer.enabled", true);
        const wrapped = window.setTimeout !== natives.setTimeout && window.clearTimeout !== natives.clearTimeout;
        window.__tfOrder = [];
        Promise.resolve().then(() => window.__tfOrder.push("microtask"));
        window.setTimeout(() => window.__tfOrder.push("timer"), 0);
        window.__tfCleared = false;
        const id = window.setTimeout(() => {
          window.__tfCleared = true;
        }, 0);
        window.clearTimeout(id);
        window.__tfRafFired = false;
        window.TubeForge.set("tamer.raf", true);
        const rafWrapped = window.requestAnimationFrame !== natives.raf;
        window.requestAnimationFrame(() => {
          window.__tfRafFired = true;
        });
        return { before, wrapped, rafWrapped };
      })()`);
      await sleep(250);
      const deferred = await session.probe(`(() => ({
        order: window.__tfOrder.slice(),
        cleared: window.__tfCleared,
        rafFired: window.__tfRafFired
      }))()`);
      const restored = await session.probe(`(() => {
        window.TubeForge.set("tamer.enabled", false);
        const natives = window.__tfNatives;
        return {
          setTimeout: window.setTimeout === natives.setTimeout,
          clearTimeout: window.clearTimeout === natives.clearTimeout,
          setInterval: window.setInterval === natives.setInterval,
          clearInterval: window.clearInterval === natives.clearInterval,
          raf: window.requestAnimationFrame === natives.raf,
          caf: window.cancelAnimationFrame === natives.caf
        };
      })()`);
      if (!installed.before) return { ok: false, note: "natives were not intact before enabling" };
      if (!installed.wrapped) return { ok: false, note: "timer wrappers did not install" };
      if (!installed.rafWrapped) return { ok: false, note: "rAF wrapper did not install" };
      if (deferred.order.join(",") !== "microtask,timer") return { ok: false, note: `unexpected order ${JSON.stringify(deferred.order)}` };
      if (deferred.cleared) return { ok: false, note: "clearTimeout did not cancel the deferred task" };
      if (!deferred.rafFired) return { ok: false, note: "deferred rAF callback never ran" };
      const notRestored = Object.entries(restored).filter(([, ok]) => !ok).map(([key]) => key);
      if (notRestored.length) return { ok: false, note: `not restored: ${notRestored.join(", ")}` };
      return { note: "microtask before timer, cancel exact, six natives restored" };
    }));

    rows.push(await check("native standards stays inert until opted in", async () => {
      const state = await session.probe(`(() => {
        const video = document.querySelector("#movie_player video");
        const feed = document.getElementById("feed-img");
        const feedBox = document.getElementById("feed");
        const check = document.getElementById("tf-check");
        return {
          disabled: window.TubeForge.get("native.enabled") === false,
          style: !document.getElementById("tubeforge-native"),
          scrollbar: getComputedStyle(feedBox).scrollbarWidth === "thin",
          appearance: getComputedStyle(check).appearance === "none",
          media: video.hasAttribute("disablepictureinpicture")
            && video.hasAttribute("disableremoteplayback")
            && video.getAttribute("controlslist") === "nodownload",
          loading: !feed.hasAttribute("loading") && !feed.hasAttribute("decoding")
        };
      })()`);
      const bad = Object.entries(state).filter(([, ok]) => !ok).map(([key]) => key);
      return bad.length
        ? { ok: false, note: `failed: ${bad.join(", ")}` }
        : { note: "off by default; custom scrollbar/appearance and media attributes untouched" };
    }));

    rows.push(await check("native standards applies CSS and reversible attributes", async () => {
      const state = await session.probe(`(() => {
        const api = window.TubeForge;
        api.set("native.enabled", true);
        const style = document.getElementById("tubeforge-native")?.textContent ?? "";
        const video = document.querySelector("#movie_player video");
        const feed = document.getElementById("feed-img");
        const playerImg = document.getElementById("player-img");
        const late = document.createElement("img");
        late.id = "tf-late-img";
        document.getElementById("feed").append(late);
        return {
          css: style.length > 0,
          scrollbars: style.includes("scrollbar-width: auto")
            && style.includes("scrollbar-color: auto")
            && getComputedStyle(document.getElementById("feed")).scrollbarWidth === "auto",
          controls: style.includes(":focus-visible")
            && style.includes("::selection")
            && style.includes("appearance: auto")
            && getComputedStyle(document.getElementById("tf-check")).appearance === "auto",
          forcedColors: style.includes("forced-colors: active"),
          motion: style.includes("prefers-reduced-motion: reduce"),
          playerExcluded: style.includes(":not(.html5-video-player)"),
          media: !video.hasAttribute("disablepictureinpicture")
            && !video.hasAttribute("disableremoteplayback")
            && !video.hasAttribute("controlslist"),
          feedLoading: feed.getAttribute("loading") === "lazy" && feed.getAttribute("decoding") === "async",
          playerUntouched: !playerImg.hasAttribute("loading") && !playerImg.hasAttribute("decoding")
        };
      })()`);
      await sleep(80);
      const observed = await session.probe(`(() => {
        const late = document.getElementById("tf-late-img");
        return late?.getAttribute("loading") === "lazy" && late?.getAttribute("decoding") === "async";
      })()`);
      const restored = await session.probe(`(() => {
        const api = window.TubeForge;
        const video = document.querySelector("#movie_player video");
        const feed = document.getElementById("feed-img");
        const late = document.getElementById("tf-late-img");
        api.set("native.loading", false);
        const loadingOff = !feed.hasAttribute("loading") && !feed.hasAttribute("decoding")
          && !late.hasAttribute("loading") && !late.hasAttribute("decoding");
        api.set("native.media", false);
        const mediaRestored = video.hasAttribute("disablepictureinpicture")
          && video.hasAttribute("disableremoteplayback")
          && video.getAttribute("controlslist") === "nodownload";
        api.set("native.controls", false);
        const controlsOff = !(document.getElementById("tubeforge-native")?.textContent ?? "").includes("::selection")
          && getComputedStyle(document.getElementById("tf-check")).appearance === "none";
        api.set("native.scrollbars", false);
        const scrollbarsOff = getComputedStyle(document.getElementById("feed")).scrollbarWidth === "thin";
        const styleGone = !document.getElementById("tubeforge-native");
        api.set("native.scrollbars", true);
        api.set("native.controls", true);
        api.set("native.media", true);
        api.set("native.loading", true);
        return { loadingOff, mediaRestored, controlsOff, scrollbarsOff, styleGone };
      })()`);
      const bad = Object.entries({ ...state, observed, ...restored })
        .filter(([, ok]) => !ok)
        .map(([key]) => key);
      return bad.length
        ? { ok: false, note: `failed: ${bad.join(", ")}` }
        : { note: "CSS applied, media/loading attributes set and restored, late image observed" };
    }));

    rows.push(await check("uninstall restores the page and removes every surface", async () => {
      const state = await session.probe(`(() => {
        const natives = window.__tfNatives;
        const video = document.querySelector("#movie_player video");
        const feed = document.getElementById("feed-img");
        const feedBox = document.getElementById("feed");
        const check = document.getElementById("tf-check");
        window.TubeForge.uninstall();
        return {
          style: !document.getElementById("tubeforge-render"),
          nativeStyle: !document.getElementById("tubeforge-native"),
          nativeMedia: video.hasAttribute("disablepictureinpicture")
            && video.hasAttribute("disableremoteplayback")
            && video.getAttribute("controlslist") === "nodownload",
          nativeLoading: !feed.hasAttribute("loading") && !feed.hasAttribute("decoding"),
          nativeScrollbars: getComputedStyle(feedBox).scrollbarWidth === "thin",
          nativeControls: getComputedStyle(check).appearance === "none",
          panel: !document.getElementById("tubeforge-panel"),
          menu: window.__gmTest?.aliveMenuIds().length === 0,
          unregistered: (window.__gmTest?.usage().GM_unregisterMenuCommand ?? 0) > 0,
          its: MediaSource.isTypeSupported === natives.its,
          setTimeout: window.setTimeout === natives.setTimeout,
          raf: window.requestAnimationFrame === natives.raf,
          handle: Boolean(window.TubeForge)
        };
      })()`);
      const bad = Object.entries(state).filter(([key, ok]) => key !== "handle" && !ok).map(([key]) => key);
      if (bad.length) return { ok: false, note: `left behind: ${bad.join(", ")}` };
      if (!state.handle) return { ok: false, note: "frozen handle disappeared (should remain read-only)" };
      return { note: "predicates, timers, native attributes, stylesheets, panel and menu command restored" };
    }));

    await session.navigate(fixtureUrl(session.baseUrl));
    await session.installProbe();
    await session.injectBundle(bundle);
    await session.waitForProbe("Boolean(window.TubeForge)");
    rows.push(await check("missing menu APIs leave the script running", async () => {
      const state = await session.probe(`(() => ({
        handle: typeof window.TubeForge,
        panel: Boolean(document.getElementById("tubeforge-panel")),
        menu: typeof window.GM_registerMenuCommand
      }))()`);
      if (state.handle !== "object") return { ok: false, note: `handle is ${state.handle}, boot aborted without the menu API` };
      if (!state.panel) return { ok: false, note: "panel did not mount without the menu API" };
      if (state.menu !== "undefined") return { ok: false, note: "menu API unexpectedly defined; this case proves nothing" };
      return { note: "boots and mounts with GM_registerMenuCommand undefined" };
    }));

    await session.navigate(fixtureUrl(session.baseUrl, { enabled: false }));
    await session.installProbe();
    await session.injectBundle(bundle);
    await sleep(150);
    rows.push(await check("non-admitted page never boots", async () => {
      const state = await session.probe(`(() => ({
        handle: typeof window.TubeForge,
        style: Boolean(document.getElementById("tubeforge-render")),
        panel: Boolean(document.getElementById("tubeforge-panel"))
      }))()`);
      if (state.handle !== "undefined" || state.style || state.panel) return { ok: false, note: "script booted on a loopback page without the fixture seam" };
      return { note: "handle absent without tf-fixture=1" };
    }));
  } finally {
    await session.destroy();
  }

  const failed = rows.some((row) => row.status === "fail");
  return {
    rows: [...rows, { name: `browser session complete (${rows.length} probes)`, status: failed ? "fail" : "pass", ms: Date.now() - start }],
    ok: !failed
  };
}
