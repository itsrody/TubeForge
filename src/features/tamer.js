/**
 * Optional scheduler tamer, inspired by CY Fung's Web CPU Tamer.
 *
 * When enabled, page callbacks scheduled through setTimeout/setInterval/
 * requestAnimationFrame are deferred past the current rendering turn using a
 * MessageChannel task. That is the smallest native shape that yields to
 * layout/paint without a timer of our own; the page's callback still runs, just
 * after the browser had a chance to breathe.
 *
 * This is deliberately opt-in and default-off. Wrapping every timer changes
 * page timing globally; YouTube's player is sensitive to stale rAF timestamps,
 * so the rAF wrapper forwards an adjusted timestamp and is separately
 * switchable. Timers and rAF are independent switches inside one enable gate.
 *
 * Cancellation stays exact: native ids are kept in Sets, clearTimeout/
 * clearInterval/cancelAnimationFrame delete before delegating, and a deferred
 * callback whose id is gone never runs.
 */
import { Scope, logger } from "../shared/runtime.js";

const EPSILON = 2 ** -26;

export class TimerTamer {
  #scope = new Scope();
  #config = { "tamer.enabled": false, "tamer.timers": true, "tamer.raf": false };
  #native = null;
  #installed = null;
  #channel = null;
  #queue = [];
  #liveTimeout = new Set();
  #liveInterval = new Set();
  #liveRaf = new Set();

  start() {}

  apply(config) {
    const wasEnabled = this.#config["tamer.enabled"];
    this.#config = config;
    if (config["tamer.enabled"] && !wasEnabled) this.#install();
    if (!config["tamer.enabled"] && wasEnabled) this.#restore();
  }

  #defer(fn) {
    if (!this.#channel) return;
    queueMicrotask(() => {
      if (!this.#channel) return;
      this.#queue.push(fn);
      this.#channel.port2.postMessage(0);
    });
  }

  #install() {
    if (this.#native) return;
    const win = globalThis;
    this.#native = {
      setTimeout: win.setTimeout,
      clearTimeout: win.clearTimeout,
      setInterval: win.setInterval,
      clearInterval: win.clearInterval,
      raf: win.requestAnimationFrame,
      caf: win.cancelAnimationFrame
    };

    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      const tasks = this.#queue;
      this.#queue = [];
      for (const task of tasks) {
        try {
          task();
        } catch (err) {
          // Preserve the page's error surface: a user callback throw must not
          // strand later deferred tasks, and it must still be reportable.
          queueMicrotask(() => {
            throw err;
          });
        }
      }
    };
    this.#channel = channel;

    const self = this;
    const native = this.#native;
    const next = {
      setTimeout(callback, wait, ...args) {
        if (typeof callback !== "function" || !self.#config["tamer.timers"]) {
          return native.setTimeout.call(win, callback, wait, ...args);
        }
        let ms = wait === undefined ? 0 : Number(wait);
        if (!Number.isFinite(ms) || ms < 0) ms = 0;
        if (ms >= 1) ms += EPSILON;
        let id = 0;
        id = native.setTimeout.call(win, function (...callbackArgs) {
          const thisArg = this;
          self.#defer(() => {
            if (!self.#liveTimeout.delete(id)) return;
            callback.apply(thisArg, callbackArgs);
          });
        }, ms, ...args);
        self.#liveTimeout.add(id);
        return id;
      },
      clearTimeout(id) {
        self.#liveTimeout.delete(id);
        return native.clearTimeout.call(win, id);
      },
      setInterval(callback, wait, ...args) {
        if (typeof callback !== "function" || !self.#config["tamer.timers"]) {
          return native.setInterval.call(win, callback, wait, ...args);
        }
        let ms = wait === undefined ? 0 : Number(wait);
        if (!Number.isFinite(ms) || ms < 0) ms = 0;
        if (ms >= 1) ms += EPSILON;
        let id = 0;
        id = native.setInterval.call(win, function (...callbackArgs) {
          const thisArg = this;
          self.#defer(() => {
            if (!self.#liveInterval.has(id)) return;
            callback.apply(thisArg, callbackArgs);
          });
        }, ms, ...args);
        self.#liveInterval.add(id);
        return id;
      },
      clearInterval(id) {
        self.#liveInterval.delete(id);
        return native.clearInterval.call(win, id);
      },
      requestAnimationFrame(callback) {
        if (typeof callback !== "function" || !self.#config["tamer.raf"]) {
          return native.raf.call(win, callback);
        }
        let id = 0;
        id = native.raf.call(win, (timestamp) => {
          const firedAt = performance.now();
          self.#defer(() => {
            if (!self.#liveRaf.delete(id)) return;
            // The callback is running after the frame it was scheduled for.
            // Advance the timestamp by the measured wait so delta-based
            // animations do not see time move backwards.
            callback.call(win, timestamp + (performance.now() - firedAt));
          });
        });
        self.#liveRaf.add(id);
        return id;
      },
      cancelAnimationFrame(id) {
        self.#liveRaf.delete(id);
        return native.caf.call(win, id);
      }
    };

    this.#installed = next;
    try {
      win.setTimeout = next.setTimeout;
      win.clearTimeout = next.clearTimeout;
      win.setInterval = next.setInterval;
      win.clearInterval = next.clearInterval;
      win.requestAnimationFrame = next.requestAnimationFrame;
      win.cancelAnimationFrame = next.cancelAnimationFrame;
      logger.log("tamer", "installed");
    } catch (err) {
      logger.warn("tamer", "Page timer functions could not be wrapped", err);
      this.#restore();
    }
  }

  #restore() {
    if (!this.#native || !this.#installed) return;
    const win = globalThis;
    const native = this.#native;
    const installed = this.#installed;
    // Restore only what is still ours. A later page patch wins; teardown must
    // not overwrite it with a stale native reference.
    if (win.setTimeout === installed.setTimeout) win.setTimeout = native.setTimeout;
    if (win.clearTimeout === installed.clearTimeout) win.clearTimeout = native.clearTimeout;
    if (win.setInterval === installed.setInterval) win.setInterval = native.setInterval;
    if (win.clearInterval === installed.clearInterval) win.clearInterval = native.clearInterval;
    if (win.requestAnimationFrame === installed.requestAnimationFrame) win.requestAnimationFrame = native.raf;
    if (win.cancelAnimationFrame === installed.cancelAnimationFrame) win.cancelAnimationFrame = native.caf;
    this.#liveTimeout.clear();
    this.#liveInterval.clear();
    this.#liveRaf.clear();
    this.#queue = [];
    this.#channel?.port1.close();
    this.#channel?.port2.close();
    this.#channel = null;
    this.#native = null;
    this.#installed = null;
    logger.log("tamer", "restored");
  }

  dispose() {
    this.#restore();
    this.#scope.dispose();
  }
}
