/**
 * Gate 4 - the artifact contract.
 *
 * Builds through the real repo command and then treats dist/ as an interface:
 * the metadata banner is what userscript managers parse, so every load-bearing
 * line is asserted here (page realm, the two menu-command grants, four match
 * lines, version from package.json). The body is checked for the three
 * constructs that can never appear in a signed userscript, GM_* is narrowed to
 * the granted menu commands, and the CSS companion must correspond to the single
 * stylesheet the build was told to own.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BUNDLE = join(HERE, "dist", "tubeforge.user.js");
const COMPANION = join(HERE, "dist", "tubeforge.css");

function readVersion() {
  return JSON.parse(readFileSync(join(HERE, "package.json"), "utf8")).version;
}

export async function run() {
  const start = Date.now();
  const version = readVersion();

  try {
    execFileSync(process.execPath, [join(HERE, "esbuild.config.mjs")], {
      cwd: HERE,
      stdio: "pipe",
      encoding: "utf8"
    });
  } catch (err) {
    return {
      rows: [{ name: "esbuild build", status: "fail", note: String(err.stderr ?? err.message).split("\n").slice(-4).join(" | ").slice(0, 240), ms: null }],
      ok: false
    };
  }

  const failures = [];
  if (!existsSync(BUNDLE)) failures.push("dist/tubeforge.user.js was not written");
  if (!existsSync(COMPANION)) failures.push("dist/tubeforge.css was not written");
  if (failures.length > 0) {
    return { rows: failures.map((note) => ({ name: "artifact", status: "fail", note, ms: null })), ok: false };
  }

  const text = readFileSync(BUNDLE, "utf8");
  const css = readFileSync(COMPANION, "utf8");
  const headerEnd = text.indexOf("==/UserScript==");
  if (headerEnd === -1) failures.push("metadata banner terminator missing");
  const header = headerEnd === -1 ? "" : text.slice(0, headerEnd);
  const body = headerEnd === -1 ? text : text.slice(headerEnd + 16);

  for (const needle of [
    "@name         TubeForge",
    `@version      ${version}`,
    "@run-at       document-start",
    "@inject-into  page",
    "@grant        GM_registerMenuCommand",
    "@grant        GM_unregisterMenuCommand",
    "@match        *://youtube.com/*",
    "@match        *://*.youtube.com/*",
    "@match        *://youtube-nocookie.com/*",
    "@match        *://*.youtube-nocookie.com/*",
    `@downloadURL  https://raw.githubusercontent.com/itsrody/TubeForge/main/dist/tubeforge.user.js`
  ]) {
    if (!header.includes(needle)) failures.push(`banner missing: ${needle.trim()}`);
  }

  if (version !== text.match(/@version\s+(\S+)/)?.[1]) failures.push("banner version differs from package.json");
  if (!body.includes("TubeForge")) failures.push("body never exposes the TubeForge handle");
  if (!body.includes("content-visibility")) failures.push("body lost the render-cost stylesheet");
  if (!body.includes("isTypeSupported")) failures.push("body lost the codec predicate patch");
  if (/\/\/[#@]\s*sourceMappingURL=/.test(text)) failures.push("source map reference leaked into the artifact");

  for (const [re, label] of [
    [/\beval\s*\(/, "eval()"],
    [/\bnew\s+Function\s*\(/, "new Function()"],
    [/\bwith\s*\(/, "with()"]
  ]) {
    if (re.test(body)) failures.push(`forbidden construct in body: ${label}`);
  }

  const allowedGm = new Set(["GM_registerMenuCommand", "GM_unregisterMenuCommand"]);
  for (const api of body.match(/\bGM_[A-Za-z]+/g) ?? []) {
    if (!allowedGm.has(api)) failures.push(`ungranted userscript API in body: ${api}`);
  }

  if (css.includes("/*")) failures.push("companion CSS still carries comments");
  if (!css.includes(".tf-panel")) failures.push("companion CSS lost the panel rules");
  if (!css.includes(".tf-launcher")) failures.push("companion CSS lost the panel launcher");

  const kb = (text.length / 1024).toFixed(1);
  const cssKb = (css.length / 1024).toFixed(1);
  if (text.length > 400 * 1024) failures.push(`bundle is ${kb} KiB; expected under 400 KiB`);

  if (failures.length > 0) {
    return {
      rows: failures.map((note) => ({ name: "artifact contract", status: "fail", note: note.slice(0, 200), ms: null })),
      ok: false
    };
  }

  return {
    rows: [
      { name: `build ${version} (${kb} KiB JS + ${cssKb} KiB CSS)`, status: "pass", ms: Date.now() - start },
      { name: "banner: page realm, menu grants, four YouTube matches", status: "pass", ms: null },
      { name: "no eval / new Function / with / ungranted GM_ in body", status: "pass", ms: null },
      { name: "stylesheets minified and paired with the artifact", status: "pass", ms: null }
    ],
    ok: true
  };
}
