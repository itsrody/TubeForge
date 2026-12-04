/**
 * Kernel: the composition root.
 *
 * It owns the settings store and the feature lifetimes, and nothing else. The
 * boot order is visible as one list: codec first (it must patch before
 * YouTube's player probes MediaSource), render and native next, then the tamer,
 * player and panel. Every feature receives the same config snapshot, and store
 * changes fan out to the same apply(config) entry point - there is no
 * per-setting wiring.
 */
import { Store } from "../shared/store.js";
import { logger } from "../shared/runtime.js";
import { CodecPolicy } from "../features/codec.js";
import { RenderPolicy } from "../features/render.js";
import { NativePolicy } from "../features/native.js";
import { TimerTamer } from "../features/tamer.js";
import { PlayerPolicy } from "../features/player.js";
import { Panel } from "../features/panel.js";

export class Kernel {
  #store = new Store();
  #features = [];
  #started = false;

  start() {
    if (this.#started) return;
    this.#started = true;

    const config = this.#store.snapshot();
    this.#features = [
      new CodecPolicy(),
      new RenderPolicy(),
      new NativePolicy(),
      new TimerTamer(),
      new PlayerPolicy(),
      new Panel({ store: this.#store })
    ];

    for (const feature of this.#features) feature.apply(config);
    for (const feature of this.#features) feature.start();

    this.#store.subscribe((next) => {
      for (const feature of this.#features) feature.apply(next);
    });

    logger.log("kernel", `started (${this.#features.length} features)`);
  }

  get(path) {
    return this.#store.get(path);
  }

  snapshot() {
    return this.#store.snapshot();
  }

  set(path, value) {
    return this.#store.set(path, value);
  }

  reset() {
    this.#store.reset();
  }

  dispose() {
    if (!this.#started) return;
    this.#started = false;
    for (let i = this.#features.length - 1; i >= 0; i--) {
      try {
        this.#features[i].dispose();
      } catch (err) {
        logger.error("kernel", "Feature dispose failed", err);
      }
    }
    this.#features = [];
    this.#store.dispose();
  }
}
