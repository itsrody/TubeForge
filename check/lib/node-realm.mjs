/**
 * Child-realm prelude for the flaws gate's isolated import smoke.
 *
 * Product modules never touch the DOM at import time; the two realm facts they
 * do need are the build-time version constant and a loader for the panel's CSS
 * text import. Seeding exactly those keeps the smoke honest: any other import
 * failure is a repo-side flaw.
 */
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith(".css")) {
      const parent = context.parentURL ?? import.meta.url;
      const css = readFileSync(fileURLToPath(new URL(specifier, parent)), "utf8");
      return {
        url: "data:text/javascript;charset=utf8," +
          encodeURIComponent(`export default ${JSON.stringify(css)};`),
        format: "module",
        shortCircuit: true
      };
    }
    return next(specifier, context);
  }
});

globalThis.__TF_VERSION__ ??= "0.0.0-check";

const url = process.argv[2];
await import(url);
