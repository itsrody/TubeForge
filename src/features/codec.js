/**
 * Codec policy - the largest single CPU lever on Firefox/YouTube.
 *
 * YouTube offers VP9/AV1 in WebM/MP4 and H.264 in MP4. Firefox can decode all
 * of them in software; VP9/AV1 are markedly more expensive at the same
 * resolution. YouTube chooses a codec by probing `MediaSource.isTypeSupported`
 * at player boot, so refusing disallowed types there makes the player select
 * an H.264 stream without touching the media pipeline.
 *
 * Safety rails:
 *   - H.264 support is probed first. A Linux build without system H.264 must
 *     not be left with no playable codec; in that case H.264 steering turns
 *     itself off for the session.
 *   - Only the static predicate is patched. `addSourceBuffer` is not forced to
 *     throw: a player that ignored the probe should still get a real engine
 *     error, not a TubeForge-shaped one.
 *   - Every mutation is reversible from the feature's scope, so the browser
 *     gate can prove teardown restores the native predicate exactly.
 */
import { Scope, logger } from "../shared/runtime.js";

const NON_H264 = /webm|vp0?8|vp0?9|av01/i;
const FRAMERATE = /framerate\s*=\s*(\d+(?:\.\d+)?)/i;
const H264_PROBE = 'video/mp4; codecs="avc1.42E01E"';

export class CodecPolicy {
  #scope = new Scope();
  #config = { "codec.h264": false, "codec.fps30": false };
  #original = null;
  #h264Supported = false;
  #patched = null;

  start() {
    const mediaSource = globalThis.MediaSource;
    if (!mediaSource || typeof mediaSource.isTypeSupported !== "function") {
      logger.log("codec", "MediaSource.isTypeSupported unavailable; codec policy is inert");
      return;
    }

    this.#original = mediaSource.isTypeSupported;
    try {
      this.#h264Supported = Boolean(this.#original.call(mediaSource, H264_PROBE));
    } catch {
      this.#h264Supported = false;
    }

    const self = this;
    const patched = function isTypeSupported(type) {
      if (typeof type !== "string") return false;
      if (self.#config["codec.h264"] && self.#h264Supported && NON_H264.test(type)) {
        return false;
      }
      if (self.#config["codec.fps30"]) {
        const match = FRAMERATE.exec(type);
        if (match && Number(match[1]) > 30) return false;
      }
      return self.#original.call(mediaSource, type);
    };

    try {
      Object.defineProperty(mediaSource, "isTypeSupported", {
        configurable: true,
        writable: true,
        value: patched
      });
      this.#patched = patched;
      this.#scope.defer(() => {
        if (mediaSource.isTypeSupported !== self.#patched) return;
        try {
          Object.defineProperty(mediaSource, "isTypeSupported", {
            configurable: true,
            writable: true,
            value: self.#original
          });
        } catch (err) {
          logger.warn("codec", "Could not restore MediaSource.isTypeSupported", err);
        }
      });
      logger.log("codec", `installed (h264=${this.#h264Supported ? "native" : "unavailable"})`);
    } catch (err) {
      logger.warn("codec", "MediaSource.isTypeSupported is not patchable", err);
    }
  }

  apply(config) {
    this.#config = config;
  }

  dispose() {
    this.#scope.dispose();
  }
}
