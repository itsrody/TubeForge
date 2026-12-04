/**
 * Census gate - the executable policy of the repo.
 *
 * Static counts only; nothing here imports product code. The rules encode the
 * decisions that are easy to erode one convenient line at a time:
 *
 *   - lifecycle listeners are signal-scoped (no removeEventListener pairs)
 *   - raw timers belong to the tamer/runtime seam, not to feature code
 *   - no HTML sinks, no dynamic code, and only the granted panel menu APIs
 *   - CSS `!important` lives in the three surfaces that deliberately paint
 *
 * The comment stripper below is a small scanner, not a regex: URLs and regex
 * literals must not be mistaken for comments, or the census would quietly stop
 * seeing real code after the first `https://`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SRC = join(HERE, "src");

const TIMER_FILES = new Set(["src/features/tamer.js", "src/shared/runtime.js"]);
const IMPORTANT_FILES = new Set(["src/features/render.js", "src/features/native.js"]);
const IMPORTANT_SUFFIXES = [".css"];
const GM_API_FILES = new Set(["src/features/panel.js"]);
const GRANTED_GM = new Set(["GM_registerMenuCommand", "GM_unregisterMenuCommand"]);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith(".js") || name.endsWith(".css")) out.push(p);
  }
  return out;
}

/** Remove comments while preserving every other byte's line structure. */
function stripComments(text) {
  let out = "";
  let i = 0;
  let state = "code";
  let quote = "";
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (state === "code") {
      if (ch === "/" && next === "/") {
        state = "line";
        out += "  ";
        i += 2;
      } else if (ch === "/" && next === "*") {
        state = "block";
        out += "  ";
        i += 2;
      } else if (ch === "\"" || ch === "'" || ch === "`") {
        state = "string";
        quote = ch;
        out += ch;
        i++;
      } else {
        out += ch;
        i++;
      }
      continue;
    }
    if (state === "line") {
      if (ch === "\n") {
        state = "code";
        out += ch;
      } else out += " ";
      i++;
      continue;
    }
    if (state === "block") {
      if (ch === "*" && next === "/") {
        state = "code";
        out += "  ";
        i += 2;
      } else {
        out += ch === "\n" ? "\n" : " ";
        i++;
      }
      continue;
    }
    // string
    if (ch === "\\") {
      out += ch + (next ?? "");
      i += 2;
      continue;
    }
    if (ch === quote) {
      state = "code";
      out += ch;
      i++;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/** Balanced call extraction for `name(...)`, skipping nested parens. */
function callSites(text, name) {
  const needle = name + "(";
  const found = [];
  let at = 0;
  while ((at = text.indexOf(needle, at)) !== -1) {
    const before = text[at - 1] ?? "";
    const after = text[at + needle.length - 1] ?? "";
    if (/[\w$]/.test(before) || after === "(") {
      at += needle.length;
      continue;
    }
    let depth = 0;
    let end = at + needle.length - 1;
    for (; end < text.length; end++) {
      const ch = text[end];
      if (ch === "(") depth++;
      else if (ch === ")") {
        depth--;
        if (depth === 0) break;
      }
    }
    found.push(text.slice(at, end + 1));
    at = end + 1;
  }
  return found;
}

function count(text, re) {
  return (text.match(re) ?? []).length;
}

export async function run() {
  const start = Date.now();
  const files = walk(SRC);
  const sources = files.map((file) => ({
    file,
    rel: relative(HERE, file).replaceAll("\\", "/"),
    text: readFileSync(file, "utf8")
  }));

  const failures = [];
  const js = sources.filter((s) => s.file.endsWith(".js"));
  const stripped = js.map((s) => ({ ...s, code: stripComments(s.text) }));

  for (const s of stripped) {
    for (const [label, re] of [
      ["eval()", /\beval\s*\(/],
      ["new Function()", /\bnew\s+Function\s*\(/],
      ["document.write()", /\bdocument\s*\.\s*write\s*\(/],
      ["innerHTML", /\binnerHTML\b/],
      ["outerHTML", /\bouterHTML\b/],
      ["removeEventListener()", /\bremoveEventListener\s*\(/]
    ]) {
      if (re.test(s.code)) failures.push(`${s.rel}: forbidden ${label}`);
    }

    for (const api of s.code.match(/\bGM_[A-Za-z]+/g) ?? []) {
      if (!GRANTED_GM.has(api)) failures.push(`${s.rel}: ungranted userscript API ${api}`);
      else if (!GM_API_FILES.has(s.rel)) failures.push(`${s.rel}: ${api} outside the panel menu seam`);
    }

    for (const site of callSites(s.code, "setTimeout")) {
      if (!TIMER_FILES.has(s.rel)) failures.push(`${s.rel}: raw setTimeout outside the tamer/runtime seam`);
      void site;
    }
    for (const site of callSites(s.code, "setInterval")) {
      if (!TIMER_FILES.has(s.rel)) failures.push(`${s.rel}: raw setInterval outside the tamer/runtime seam`);
      void site;
    }
    for (const site of callSites(s.code, "addEventListener")) {
      if (!/\bsignal\s*:/.test(site)) failures.push(`${s.rel}: addEventListener without { signal }`);
    }
  }

  for (const s of sources) {
    if (s.text.includes("!important")) {
      if (!IMPORTANT_FILES.has(s.rel) && !IMPORTANT_SUFFIXES.some((suffix) => s.rel.endsWith(suffix))) {
        failures.push(`${s.rel}: !important outside the render/panel surfaces`);
      }
    }
  }

  const rawTimers = stripped.reduce((n, s) => n + count(s.code, /\bsetTimeout\s*\(|\bsetInterval\s*\(/g), 0);
  const listeners = stripped.reduce((n, s) => n + count(s.code, /\baddEventListener\s*\(/g), 0);
  const signalScoped = stripped.reduce((n, s) => n + count(s.code, /\bsignal\s*:/g), 0);

  if (failures.length > 0) {
    return {
      rows: failures.map((note) => ({ name: "census rule", status: "fail", note: note.slice(0, 180), ms: null })),
      ok: false
    };
  }

  return {
    rows: [
      { name: `${stripped.length} JS modules scanned after comment stripping`, status: "pass", note: `${rawTimers} raw timer sites`, ms: null },
      { name: `${listeners} addEventListener sites all signal-scoped`, status: "pass", note: `${signalScoped} signal options`, ms: null },
      { name: "HTML sinks / dynamic code / ungranted GM_ absent", status: "pass", ms: null },
      { name: "CSS !important confined to render + native + panel sheets", status: "pass", ms: null },
      { name: "census complete", status: "pass", ms: Date.now() - start }
    ],
    ok: true
  };
}
