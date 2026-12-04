/**
 * Boot seam. This file is intentionally tiny: it decides whether the document
 * is a YouTube player document, installs the kernel synchronously (codec and
 * tamer patches must precede YouTube's own scripts at document-start), and
 * exposes the local debug/control handle.
 *
 * The only userscript-manager APIs are the panel menu grants, consumed by
 * `features/panel.js`. TubeForge otherwise runs in the page realm under
 * `@inject-into page` so `MediaSource` and the page's timer functions are the
 * real page objects, not a sandbox wrapper.
 */
import { Kernel } from "./kernel/kernel.js";
import { DEBUG_HASH, VERSION, isTargetPage } from "./shared/contract.js";
import { logger, setDebug } from "./shared/runtime.js";

const HANDLE = "TubeForge";

function boot() {
  if (!isTargetPage()) return;

  if (Object.prototype.hasOwnProperty.call(window, HANDLE)) {
    logger.warn("kernel", "duplicate boot ignored");
    return;
  }

  setDebug(location.hash.includes(DEBUG_HASH));
  const kernel = new Kernel();

  try {
    kernel.start();
  } catch (err) {
    logger.error("kernel", "Boot failed", err);
  }

  const api = Object.freeze({
    version: VERSION,
    get config() {
      return kernel.snapshot();
    },
    get(path) {
      return kernel.get(path);
    },
    set(path, value) {
      return kernel.set(path, value);
    },
    reset() {
      kernel.reset();
    },
    uninstall() {
      kernel.dispose();
    }
  });

  Object.defineProperty(window, HANDLE, {
    value: api,
    writable: false,
    configurable: false
  });

  logger.log("kernel", `TubeForge ${VERSION} booted`);
}

boot();
