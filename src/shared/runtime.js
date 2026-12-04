/**
 * Shared page runtime: lifecycle scopes, the one fan-out owner, scheduling and
 * debug chatter. Nothing here knows about YouTube or any feature.
 *
 * The scheduler façade is intentionally tiny. Firefox 161 ships
 * `scheduler.postTask`, so TubeForge never needs a timer polyfill; the fallback
 * exists only for the Node import smoke and for unusual manager page realms.
 * Raw `setTimeout` is never used by product code - the tamer feature wraps the
 * page's timers, and feature code must not become collateral damage.
 */

const nativeSetTimer = globalThis.setTimeout;
const nativeClearTimer = globalThis.clearTimeout;

/**
 * Schedule one task through the platform scheduler when present. The returned
 * handle is real cancellation on both paths. The task's rejection is swallowed
 * because callers deliberately do not await fire-and-forget scheduling.
 */
export function postTask(fn, { priority = "user-visible", delay = 0, signal } = {}) {
  if (signal?.aborted) return { abort() {} };

  const controller = new AbortController();
  const release = new AbortController();
  const end = () => {
    release.abort();
    controller.abort();
  };
  signal?.addEventListener("abort", end, { signal: release.signal });

  if (globalThis.scheduler?.postTask) {
    const task = globalThis.scheduler.postTask(() => {
      release.abort();
      if (!controller.signal.aborted) fn();
    }, { priority, delay, signal: controller.signal });
    task.catch(() => {});
  } else {
    const timer = nativeSetTimer.call(globalThis, () => {
      release.abort();
      if (!controller.signal.aborted) fn();
    }, delay);
    release.signal.addEventListener("abort", () => nativeClearTimer.call(globalThis, timer), { once: true });
  }

  return { abort: end };
}

/** Cancellable delay on the same façade. The native timer captured at module
 *  load is deliberate: this is the runtime's own clock, so enabling the page
 *  timer tamer cannot postpone the one-shot waits features own. */
export function delay(fn, ms) {
  const controller = new AbortController();
  const timer = nativeSetTimer.call(globalThis, () => {
    controller.abort();
    fn();
  }, ms);
  controller.signal.addEventListener(
    "abort",
    () => nativeClearTimer.call(globalThis, timer),
    { once: true }
  );
  return () => controller.abort();
}

/**
 * Lifecycle scope: one AbortController with idempotent disposal and
 * reverse-order cleanup registration. Every listener and observer a feature
 * owns is registered with `{ signal: scope.signal }`; disposers exist only for
 * things with no signal form (style elements, patched natives).
 */
export class Scope {
  #controller = new AbortController();
  #disposers = null;

  get signal() {
    return this.#controller.signal;
  }

  get disposed() {
    return this.#controller.signal.aborted;
  }

  defer(fn) {
    if (this.disposed) {
      this.#run(fn);
      return;
    }
    (this.#disposers ??= []).push(fn);
  }

  #run(fn) {
    try {
      fn();
    } catch (err) {
      logger.error("scope", "A disposer threw during teardown", err);
    }
  }

  dispose() {
    if (this.disposed) return;
    this.#controller.abort();
    const disposers = this.#disposers;
    this.#disposers = null;
    if (disposers) {
      for (let i = disposers.length - 1; i >= 0; i--) this.#run(disposers[i]);
    }
  }
}

/**
 * A single native EventTarget carrying one event per instance. Subscriptions
 * are callables and Disposables; the platform removes listeners when the
 * owner signal aborts, so no manual add/remove pairs exist anywhere.
 */
export class Fan extends EventTarget {
  #type;

  constructor(tag) {
    super();
    this.#type = `tf:fan-${tag}`;
  }

  emit(payload) {
    this.dispatchEvent(new CustomEvent(this.#type, { detail: payload }));
  }

  subscribe(cb, { signal } = {}) {
    const release = new AbortController();
    if (signal?.aborted) {
      release.abort();
    } else {
      this.addEventListener(this.#type, (event) => cb(event.detail), { signal: release.signal });
      signal?.addEventListener("abort", release.abort.bind(release), {
        once: true,
        signal: release.signal
      });
    }
    const dispose = () => release.abort();
    dispose[Symbol.dispose] = dispose;
    return dispose;
  }
}

/* Debug runtime. Disabled chatter costs one boolean check; warnings and errors
 * stay unconditional because they mark an exceptional path a user can report. */
const PREFIX = "[TubeForge]";
const CHANNEL_COLORS = {
  kernel: "#FF6B35",
  codec: "#7DDB8A",
  render: "#66C7FF",
  tamer: "#D9A6FF",
  player: "#FFD166",
  panel: "#4ECDC4"
};

let logsEnabled = false;

function emit(kind, channel, args) {
  const color = CHANNEL_COLORS[channel] || "#FF6B35";
  const sink = kind === "error" ? console.error : kind === "warn" ? console.warn : console.log;
  sink.call(console, `%c${PREFIX}%c[${channel}]`, `color:${color};font-weight:bold`, "color:inherit", ...args);
}

export const logger = {
  log(channel, ...args) {
    if (logsEnabled) emit("log", channel, args);
  },
  warn(channel, ...args) {
    emit("warn", channel, args);
  },
  error(channel, ...args) {
    emit("error", channel, args);
  },
  get enabled() {
    return logsEnabled;
  }
};

export function setDebug(on) {
  logsEnabled = Boolean(on);
}
