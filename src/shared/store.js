/**
 * Settings storage - the one owner of page-origin persistence.
 *
 * TubeForge runs in the page realm (`@inject-into page`) because codec steering
 * patches `MediaSource` and scheduler taming patches the page's own timer
 * functions. The only granted manager APIs are the two panel menu commands, so
 * the config document still lives in YouTube-origin localStorage. Only this
 * module touches it; everything else reads through the store, so schema
 * validation and cross-tab adoption cannot be bypassed by a feature.
 */
import { CONFIG_KEY, SETTINGS, defaultConfig, isAdmittedValue } from "./contract.js";
import { Fan, Scope, logger } from "./runtime.js";

/** One-time key renames from the pre-panel build. */
const LEGACY_PATHS = {
  "hud.button": "panel.button"
};

function storage() {
  try {
    return globalThis.localStorage;
  } catch {
    // Storage can throw in hardened/private contexts. The script keeps running
    // with in-memory defaults rather than taking the whole page down.
    return null;
  }
}

function readDocument() {
  const ls = storage();
  if (!ls) return {};
  let raw;
  try {
    raw = JSON.parse(ls.getItem(CONFIG_KEY) || "{}");
  } catch {
    // A corrupt or foreign value is not an error path worth surfacing: the
    // schema below replaces every unknown/malformed field with its default.
    raw = {};
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw;
}

function sanitize(raw) {
  const out = defaultConfig();
  for (const row of SETTINGS) {
    let value = raw[row.path];
    if (!isAdmittedValue(row, value)) {
      for (const [oldPath, newPath] of Object.entries(LEGACY_PATHS)) {
        if (newPath === row.path && isAdmittedValue(row, raw[oldPath])) {
          value = raw[oldPath];
          break;
        }
      }
    }
    if (isAdmittedValue(row, value)) out[row.path] = value;
  }
  return out;
}

function same(a, b) {
  for (const row of SETTINGS) {
    if (a[row.path] !== b[row.path]) return false;
  }
  return true;
}

export class Store {
  #config;
  #fan = new Fan("settings");
  #scope = new Scope();

  constructor() {
    this.#config = sanitize(readDocument());
    globalThis.addEventListener("storage", (event) => {
      if (event.key !== CONFIG_KEY) return;
      this.#adopt(sanitize(readDocument()));
    }, { signal: this.#scope.signal });
  }

  get(path) {
    return this.#config[path];
  }

  snapshot() {
    return { ...this.#config };
  }

  set(path, value) {
    const row = SETTINGS.find((item) => item.path === path);
    if (!row || !isAdmittedValue(row, value)) return false;
    if (this.#config[path] === value) return true;
    this.#config = { ...this.#config, [path]: value };
    this.#persist();
    this.#fan.emit(this.snapshot());
    return true;
  }

  reset() {
    this.#config = defaultConfig();
    this.#persist();
    this.#fan.emit(this.snapshot());
  }

  subscribe(cb) {
    return this.#fan.subscribe(cb, { signal: this.#scope.signal });
  }

  #adopt(next) {
    if (same(this.#config, next)) return;
    this.#config = next;
    this.#fan.emit(this.snapshot());
  }

  #persist() {
    const ls = storage();
    if (!ls) return;
    try {
      ls.setItem(CONFIG_KEY, JSON.stringify(this.#config));
    } catch (err) {
      // Quota/private-mode failure is a persisted-path failure, not a reason
      // to stop the current session's in-memory settings.
      logger.warn("kernel", "Settings could not be persisted", err);
    }
  }

  dispose() {
    this.#scope.dispose();
  }
}
