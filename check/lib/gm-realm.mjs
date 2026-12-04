/**
 * The manager (GM) realm used by the browser gate - a small, faithful mirror of
 * the parts of Violentmonkey 2.50 that TubeForge actually ships against.
 *
 * TubeForge grants exactly two APIs, so the realm's job is narrow and testable:
 *   - parseUserScriptHeader: the @grant/@match set the bundle really shipped.
 *   - installGMRealm: a page-realm surface built from those grants only. An
 *     API outside the header stays `undefined`, exactly as in a manager that
 *     was not asked to grant it, so the runtime cannot drift from the banner.
 *   - Menu commands follow VM's own semantics: `options.id` (or the caption)
 *     is the key, re-registering the same key updates in place, and unregister
 *     accepts the key or the caption. `__gmTest` exposes the audit surface the
 *     browser cases use to invoke the command and check teardown.
 *   - Forensics hooks (`__tfErrors`, `__tfConsole`) turn an uncaught boot error
 *     or a logged kernel failure into a gate-visible fact instead of a silent
 *     missing panel.
 *
 * `installGMRealm` is deliberately self-contained: the browser driver
 * serializes its source into the page realm, so it cannot close over anything
 * in this module.
 */

/** Pull the ==UserScript== block the bundle actually shipped. */
export function parseUserScriptHeader(source) {
  const cut = source.indexOf("==/UserScript==");
  const block = cut >= 0 ? source.slice(0, cut + 15) : "";
  const lines = block.split("\n").map((line) => line.trim());
  const pick = (needle) => {
    const values = [];
    for (const line of lines) {
      const match = new RegExp(`^//\\s*${needle}\\s+(.+)$`).exec(line);
      if (match) values.push(match[1].trim());
    }
    return values;
  };
  return {
    name: pick("@name")[0] ?? "",
    version: pick("@version")[0] ?? "",
    description: pick("@description")[0] ?? "",
    grants: pick("@grant"),
    matches: pick("@match"),
    meta: block
  };
}

/**
 * Install the granted manager surface into the current page document.
 * `config` is JSON-serializable: { version, grants, header }.
 */
/* eslint-disable */
export function installGMRealm({ version, grants, header }) {
  // Self-contained by contract: this function is serialized into the page, so
  // every name it needs must live in this body.
  const supported = {
    GM_registerMenuCommand(title, fn, options) {
      touch("GM_registerMenuCommand");
      const text = String(title);
      // VM 2.15.9+/2.50 semantics: the id defaults to the caption, and a
      // re-registration with the same id replaces the entry in place.
      const id = options?.id != null ? options.id : text;
      const entry = { id, title: text, fn, options: options ?? null };
      const i = menus.findIndex((item) => item.id === id);
      if (i >= 0) menus[i] = entry;
      else menus.push(entry);
      return id;
    },
    GM_unregisterMenuCommand(key) {
      touch("GM_unregisterMenuCommand");
      let i = menus.findIndex((item) => item.id === key);
      if (i < 0) i = menus.findIndex((item) => item.title === key);
      if (i >= 0) menus.splice(i, 1);
    }
  };

  const menus = [];
  const used = {};
  const skipped = [];
  const surface = grants ?? Object.keys(supported);

  function touch(api) {
    used[api] = (used[api] ?? 0) + 1;
  }

  for (const grant of surface) {
    const fn = supported[grant];
    if (typeof fn === "function") window[grant] = fn;
    else skipped.push(grant);
  }

  window.GM_info = {
    script: {
      name: header?.name ?? "",
      description: header?.description ?? "",
      version,
      grant: [...surface],
      matches: [...(header?.matches ?? [])]
    },
    scriptMetaStr: header?.meta ?? "",
    scriptHandler: "Violentmonkey",
    injectInto: "page",
    isIncognito: false,
    version: "2.50.0"
  };

  // Test hooks (not part of the GM surface). Cases invoke the recorded command
  // exactly as the Violentmonkey popup would and inspect teardown/usage.
  window.__gmTest = {
    usage: () => ({ ...used }),
    aliveMenuIds: () => menus.map((entry) => entry.id),
    menus: () => menus.map((entry) => ({ id: entry.id, title: entry.title, fn: entry.fn })),
    grants: () => [...surface],
    skipped: () => [...skipped],
    surface: () => Object.keys(window)
      .filter((key) => key === "GM_info" || key.startsWith("GM_"))
      .sort()
  };

  // Forensics: an uncaught boot error or a logger.error reaches the gate
  // instead of leaving only a missing panel behind.
  window.__tfErrors = [];
  window.__tfConsole = [];
  window.addEventListener("error", (event) => {
    if (event instanceof ErrorEvent && event.message) {
      window.__tfErrors.push(String(event.message).slice(0, 200));
    }
  });
  window.addEventListener("unhandledrejection", (event) => {
    window.__tfErrors.push("rejection: " + String(event.reason).slice(0, 200));
  });
  const originalError = console.error;
  console.error = (...parts) => {
    window.__tfConsole.push(
      parts.map((part) => String(part?.message ?? part)).join(" ").slice(0, 200)
    );
    originalError.apply(console, parts);
  };

  return {
    installed: surface.filter((grant) => typeof supported[grant] === "function"),
    skipped
  };
}
