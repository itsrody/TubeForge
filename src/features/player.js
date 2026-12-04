/**
 * Player preferences: an optional quality ceiling and hidden-tab pause.
 *
 * YouTube's player is an SPA constant across navigations, but the player
 * quality resets when a new video loads. The quality call is therefore
 * idempotent per player+setting and is re-armed by YouTube's own navigation
 * events (`yt-navigate-finish`, `yt-page-data-updated`) rather than polled.
 *
 * The small MutationObserver exists only until the player is first found. On a
 * normal watch page it disconnects immediately; in a cold SPA boot it retires
 * after a short bounded window, and later navigations are event-driven.
 */
import { QUALITY_CODES } from "../shared/contract.js";
import { Scope, delay, logger } from "../shared/runtime.js";

export class PlayerPolicy {
  #scope = new Scope();
  #config = {};
  #observer = null;
  #stopWatch = null;
  #lastPlayer = null;
  #lastQuality = null;

  start() {
    document.addEventListener("yt-navigate-finish", () => this.#retry(true), {
      signal: this.#scope.signal
    });
    document.addEventListener("yt-page-data-updated", () => this.#retry(true), {
      signal: this.#scope.signal
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && this.#config["player.pauseHidden"]) this.#pauseAll();
    }, { signal: this.#scope.signal });

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => this.#retry(true), {
        once: true,
        signal: this.#scope.signal
      });
    } else {
      this.#retry(true);
    }

    this.#scope.defer(() => this.#stopObserving());
  }

  apply(config) {
    const changed = this.#config["player.maxQuality"] !== config["player.maxQuality"];
    this.#config = config;
    if (changed) this.#retry(true);
  }

  #retry(force) {
    if (!this.#apply(force)) this.#observe();
  }

  #apply(force) {
    const player = document.getElementById("movie_player") ||
      document.querySelector(".html5-video-player");
    if (!player) return false;

    const name = this.#config["player.maxQuality"] ?? "auto";
    if (name === "auto") {
      this.#lastPlayer = player;
      this.#lastQuality = "auto";
      return true;
    }
    const code = QUALITY_CODES[name];
    if (!code) return true;
    if (!force && this.#lastPlayer === player && this.#lastQuality === name) return true;

    try {
      if (typeof player.setPlaybackQualityRange === "function") {
        player.setPlaybackQualityRange("tiny", code);
      } else if (typeof player.setPlaybackQuality === "function") {
        player.setPlaybackQuality(code);
      }
      this.#lastPlayer = player;
      this.#lastQuality = name;
      logger.log("player", `quality ceiling ${name}`);
    } catch (err) {
      logger.warn("player", "YouTube rejected the quality ceiling", err);
    }
    return true;
  }

  #pauseAll() {
    for (const video of document.querySelectorAll("video")) {
      try {
        video.pause();
      } catch (err) {
        logger.log("player", "pause on hidden was refused", err);
      }
    }
  }

  #observe() {
    if (this.#observer) return;
    this.#observer = new MutationObserver(() => {
      if (this.#apply(false)) this.#stopObserving();
    });
    this.#observer.observe(document.documentElement || document, {
      childList: true,
      subtree: true
    });
    this.#stopWatch = delay(() => this.#stopObserving(), 12000);
  }

  #stopObserving() {
    this.#stopWatch?.();
    this.#stopWatch = null;
    this.#observer?.disconnect();
    this.#observer = null;
  }

  dispose() {
    this.#scope.dispose();
    this.#stopObserving();
  }
}
