import { build, context } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import process from "node:process";

const PACKAGE_VERSION = JSON.parse(readFileSync("./package.json", "utf8")).version;

if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(PACKAGE_VERSION)) {
  throw new Error(
    `package.json version "${PACKAGE_VERSION}" is not MAJOR.MINOR.PATCH; ` +
      `userscript managers order @version numerically`
  );
}

// The banner is the install contract. `@inject-into page` is load-bearing, not
// cosmetic: MediaSource and the page timer functions can only be patched when
// the script runs in the page realm. The only grants are the two panel menu
// commands; config storage stays in page-origin localStorage. The four @match
// lines cover apex and subdomains for both youtube.com and youtube-nocookie.com.
const banner = `// ==UserScript==
// @name         TubeForge
// @namespace    https://github.com/itsrody/TubeForge
// @version      ${PACKAGE_VERSION}
// @description  Firefox 161+ YouTube performance: H.264 steering, render-cost cuts, optional native-standard and scheduler-tamer switches, and a local settings panel
// @author       itsrody
// @match        *://youtube.com/*
// @match        *://*.youtube.com/*
// @match        *://youtube-nocookie.com/*
// @match        *://*.youtube-nocookie.com/*
// @run-at       document-start
// @inject-into  page
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @downloadURL  https://raw.githubusercontent.com/itsrody/TubeForge/main/dist/tubeforge.user.js
// @supportURL   https://github.com/itsrody/TubeForge/issues
// @homepageURL  https://github.com/itsrody/TubeForge
// @license      MIT
// ==/UserScript==
`;

/**
 * Conservative CSS minifier, carried from PlayerForge's floor-probed version.
 * It drops comments, collapses whitespace, and strips runs only next to
 * structural delimiters while preserving the two grammar classes that require
 * a space: media-query `and`/`not` after `)` and calc's `+`/`-` infix.
 */
function minifyCss(css) {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const collapsed = noComments.replace(/\s+/g, " ");
  const delimSlim = collapsed.replace(/\s*([{};:,(])\s*/g, (match, delim, offset, text) => {
    const hadRun = match[0] === " ";
    const before = offset > 0 ? text[offset - 1] : "";
    const runMerges = delim === "(" || delim === ":";
    return runMerges && hadRun && /[A-Za-z0-9_%.@#-]/.test(before) ? " " + delim : delim;
  });
  return delimSlim.replace(/\)\s*/g, (match, offset, text) => (
    /[A-Za-z+-]/.test(text[offset + match.length] ?? "") ? ") " : ")"
  )).trim();
}

function minifyCssPlugin() {
  const cache = new Map();
  return {
    name: "tf-minify-css",
    setup(build) {
      build.onLoad({ filter: /\.css$/ }, async (args) => {
        let out = cache.get(args.path);
        if (out === undefined) {
          out = minifyCss(readFileSync(args.path, "utf8"));
          cache.set(args.path, out);
        }
        return { contents: out, loader: "text" };
      });
      build.onEnd(() => {
        if (cache.size !== 1) {
          throw new Error(
            `tf-minify-css saw ${cache.size} stylesheets; the dist companion assumes exactly one`
          );
        }
        for (const [path, css] of cache) {
          const digest = createHash("sha256").update(css).digest("hex");
          console.log(`[TubeForge] css fingerprint ${path}: sha256=${digest.slice(0, 16)}…`);
        }
        const dir = new URL("./dist/", import.meta.url);
        mkdirSync(dir, { recursive: true });
        writeFileSync(new URL("./dist/tubeforge.css", import.meta.url), cache.values().next().value);
        console.log("[TubeForge] wrote dist/tubeforge.css");
      });
    }
  };
}

const shared = {
  entryPoints: ["src/entry.js"],
  bundle: true,
  format: "iife",
  target: ["firefox161"],
  outfile: "dist/tubeforge.user.js",
  banner: { js: banner },
  define: { __TF_VERSION__: JSON.stringify(PACKAGE_VERSION) },
  loader: { ".css": "text" },
  plugins: [minifyCssPlugin()],
  charset: "utf8",
  legalComments: "none",
  sourcemap: false,
  logLevel: "info"
};

const watch = process.argv.includes("--watch");

function verifyMinified(text) {
  const body = text.slice(text.indexOf("==/UserScript==") + 16);
  if (!text.startsWith("// ==UserScript==")) {
    throw new Error("min build: metadata banner displaced from file head");
  }
  for (const needle of [
    "@name         TubeForge",
    `@version      ${PACKAGE_VERSION}`,
    "@grant        GM_registerMenuCommand",
    "@grant        GM_unregisterMenuCommand",
    "@inject-into  page",
    "@match        *://*.youtube.com/*",
    "@downloadURL  https://raw.githubusercontent.com/itsrody/TubeForge/main/dist/tubeforge.user.js"
  ]) {
    if (!text.includes(needle)) {
      throw new Error(`min build: metadata line missing: ${needle.trim().split(/\s+/)[0]}`);
    }
  }
  for (const [re, label] of [
    [/\beval\s*\(/, "eval"],
    [/\bnew\s+Function\s*\(/, "new Function"],
    [/\bwith\s*\(/, "with"]
  ]) {
    if (re.test(body)) {
      throw new Error(`min build: forbidden construct '${label}' in body`);
    }
  }
  const allowedGm = new Set(["GM_registerMenuCommand", "GM_unregisterMenuCommand"]);
  for (const api of body.match(/\bGM_[A-Za-z]+/g) ?? []) {
    if (!allowedGm.has(api)) {
      throw new Error(`min build: ungranted userscript API '${api}' in body`);
    }
  }
}

if (watch) {
  const ctx = await context({ ...shared, minify: true });
  await ctx.watch();
  console.log("[TubeForge] watching (minified)...");
} else {
  const minifiedOpts = { ...shared, minify: true };
  await build(minifiedOpts);
  console.log("[TubeForge] built minified bundle");

  const second = await build({ ...minifiedOpts, write: false });
  const onDisk = readFileSync(shared.outfile, "utf8");
  const inMemory = second.outputFiles[0].text;
  if (onDisk !== inMemory) {
    throw new Error("min build: non-deterministic output (disk vs rebuild mismatch)");
  }
  verifyMinified(inMemory);
  console.log("[TubeForge] min build verified: header intact, page realm, no eval/with/new Function/ungranted GM_");
}
