/**
 * Native Firefox session for the check tool.
 *
 * The gate runs the real minified bundle in a real Firefox page realm. No
 * userscript manager is involved: the bundle patches the page's own
 * `MediaSource` and timer functions, exactly as it does under
 * `@inject-into page`. The single manager seam (the panel menu command) is
 * provided by a page-realm shim in the browser gate.
 *
 * The window is real (not headless): on macOS the Background Task Management
 * daemon reaps windowless Firefox processes after roughly thirty seconds, and
 * a gate that dies halfway is worse than a brief visible window.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, mkdtempSync, rmSync, chmodSync } from "node:fs";
import { createServer } from "node:http";
import { join, basename, dirname } from "node:path";
import { homedir, tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { FIXTURE_HTML, FIXTURE_PATH } from "./fixture.mjs";
import { installGMRealm } from "./gm-realm.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");

const BROWSERS = [
  process.env.FIREFOX_PATH,
  "/Applications/Firefox.app/Contents/MacOS/firefox",
  join(homedir(), "Applications", "Firefox.app", "Contents", "MacOS", "firefox")
].filter((p) => p && existsSync(p));

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function binaryVersion(binary) {
  try {
    return execFileSync(binary, ["--version"], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] })
      .match(/(\d+\.\d+(?:\.\d+)?)/)?.[1] ?? null;
  } catch {
    return null;
  }
}

function chmodX(path) {
  try {
    chmodSync(path, 0o755);
  } catch {}
}

function cachedDriver() {
  const plat = process.arch === "arm64" ? "mac-arm64" : "mac-x64";
  const dir = join(homedir(), ".cache", "selenium", "geckodriver", plat);
  if (!existsSync(dir)) return null;
  let best = null;
  try {
    for (const name of readdirSync(dir)) if (best === null || name > best) best = name;
  } catch {}
  if (best === null) return null;
  const path = join(dir, best, "geckodriver");
  if (!existsSync(path)) return null;
  chmodX(path);
  return path;
}

function scanDrivers() {
  return [
    process.env.GECKODRIVER_PATH,
    "/opt/homebrew/bin/geckodriver",
    "/usr/local/bin/geckodriver",
    cachedDriver()
  ].filter((p) => p && existsSync(p));
}

function driverLabel(path) {
  try {
    const out = execFileSync(path, ["--version"], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
    return `${basename(path)} ${out.match(/(\d+\.\d+(?:\.\d+)?)/)?.[1] ?? "?"}`;
  } catch {
    return `${basename(path)} (unversioned)`;
  }
}

/** Informational disk probe for the runner; launch owns the actual fallback. */
export function ensureFirefoxDriver() {
  const browser = BROWSERS[0];
  console.log(`  browser probe: ${browser ? `${basename(browser)} (firefox ${binaryVersion(browser) ?? "unknown"})` : "NO FIREFOX BINARY FOUND"}`);
  const drivers = scanDrivers();
  if (drivers.length === 0) console.log("  driver probe: none on disk; Selenium Manager will resolve one");
  for (const path of drivers) console.log(`  driver probe: ${driverLabel(path)}`);
}

export class BrowserSession {
  #driver;
  #profileDir;
  #server;
  #routes = new Map();
  #port = 0;

  static async launch() {
    const binary = BROWSERS[0];
    if (!binary) throw new Error("no Firefox binary found (set FIREFOX_PATH or install Firefox)");
    const version = binaryVersion(binary);
    console.log(`  browser: ${basename(binary)} (firefox ${version ?? "unknown"})`);

    const profileDir = mkdtempSync(join(tmpdir(), "tubeforge-check-"));
    const { Builder } = await import("selenium-webdriver");
    const firefox = await import("selenium-webdriver/firefox.js");

    const options = new firefox.Options()
      .setBinary(binary)
      .setAcceptInsecureCerts(true)
      .addArguments("--window-size=1440,900");

    const candidates = [];
    const local = scanDrivers()[0] ?? null;
    if (local) {
      console.log(`  driver: ${driverLabel(local)}`);
      candidates.push(new firefox.ServiceBuilder(local));
    }
    candidates.push(new firefox.ServiceBuilder());

    const errors = [];
    let driver = null;
    for (const service of candidates) {
      try {
        driver = await new Builder()
          .forBrowser("firefox")
          .setFirefoxOptions(options)
          .setFirefoxService(service)
          .build();
        break;
      } catch (err) {
        errors.push(String(err.message ?? err).split("\n")[0].slice(0, 160));
      }
    }
    if (!driver) throw new Error(`geckodriver launch failed:\n  ${errors.join("\n  ")}`);

    // Prove the session actually became responsive before handing it to cases.
    await driver.get("about:blank");
    const deadline = Date.now() + 15000;
    let responsive = false;
    while (Date.now() < deadline) {
      try {
        await driver.executeScript("window.__tfCheckReady = true");
        responsive = await driver.executeScript("return window.__tfCheckReady === true");
      } catch {}
      if (responsive) break;
      await sleep(250);
    }
    if (!responsive) {
      try { await driver.quit(); } catch {}
      try { rmSync(profileDir, { recursive: true, force: true }); } catch {}
      throw new Error("Firefox session never answered the about:blank sentinel");
    }

    return new BrowserSession(driver, profileDir);
  }

  constructor(driver, profileDir) {
    this.#driver = driver;
    this.#profileDir = profileDir;
  }

  get raw() {
    return this.#driver;
  }

  eval(fn, ...args) {
    return this.#driver.executeScript(fn, ...args);
  }

  registerFixture(path, html) {
    this.#routes.set(path, html);
  }

  async startFixtureServer() {
    if (this.#server) return this.baseUrl;
    this.registerFixture(FIXTURE_PATH, FIXTURE_HTML);
    this.#server = createServer((req, res) => {
      const path = (req.url ?? "/").split("?")[0];
      const html = this.#routes.get(path);
      if (html === undefined) {
        res.writeHead(404);
        res.end("not found");
        return;
      }
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store"
      });
      res.end(html);
    });
    await new Promise((resolve) => this.#server.listen(0, "127.0.0.1", resolve));
    this.#port = this.#server.address().port;
    return this.baseUrl;
  }

  get baseUrl() {
    return `http://127.0.0.1:${this.#port}`;
  }

  async navigate(url) {
    await this.#driver.get(url);
  }

  /**
   * Page-realm probe seam. WebDriver's own script context is an Xray sandbox:
   * its `MediaSource` and timer wrappers are not the objects TubeForge patches
   * in the page. A tiny inline script installs an indirect eval in the page
   * realm, so every assertion observes exactly what a site script observes.
   * The fixture has no CSP; real YouTube is never probed this way.
   */
  async installProbe() {
    await this.eval(function main() {
      const el = document.createElement("script");
      el.textContent = "window.__tfProbe = function (source) { return (0, eval)(source); };";
      (document.head || document.documentElement).appendChild(el);
      el.remove();
    });
    return this;
  }

  probe(source) {
    return this.eval(function main(code) {
      return window.__tfProbe(code);
    }, source);
  }

  /**
   * Install the manager realm before the bundle. The installer is serialized
   * into the page realm on purpose: the bundle is injected as a page script,
   * so a GM global assigned through WebDriver's Xray context would be invisible
   * to it. `grants` comes from the shipped banner, never from a hand list.
   */
  injectGMRealm({ version, grants = null, header = null } = {}) {
    const call = `(${installGMRealm.toString()})(${JSON.stringify({ version, grants, header })})`;
    return this.probe(call);
  }

  injectBundle(source) {
    const marker = source.indexOf("==/UserScript==");
    const body = marker === -1 ? source : source.slice(marker + 16);
    return this.eval(function main(code) {
      const el = document.createElement("script");
      el.textContent = code;
      (document.head || document.documentElement).appendChild(el);
      el.remove();
    }, body);
  }

  async waitFor(fn, timeoutMs = 5000, intervalMs = 40) {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    while (Date.now() < deadline) {
      try {
        last = await this.#driver.executeScript(fn);
        if (last) return last;
      } catch (err) {
        last = String(err.message ?? err);
      }
      await sleep(intervalMs);
    }
    throw new Error(`timeout after ${timeoutMs}ms - last=${JSON.stringify(last)}`);
  }

  async waitForProbe(source, timeoutMs = 5000, intervalMs = 40) {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    while (Date.now() < deadline) {
      try {
        last = await this.probe(source);
        if (last) return last;
      } catch (err) {
        last = String(err.message ?? err);
      }
      await sleep(intervalMs);
    }
    throw new Error(`page probe timeout after ${timeoutMs}ms - last=${JSON.stringify(last)}`);
  }

  async destroy() {
    try { this.#server?.close(); } catch {}
    try { await this.#driver?.quit(); } catch {}
    try { rmSync(this.#profileDir, { recursive: true, force: true }); } catch {}
  }
}

export { ROOT };
