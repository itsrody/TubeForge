# AGENTS.md

TubeForge is a Firefox 161+ / Violentmonkey userscript for YouTube performance.
This file is the working contract for changes: architecture, invariants, check
tool, and release workflow.

## Workflow law

- Run **all** gates after any source change: `npm test`.
- Before summarizing or proposing a commit, get **2–3 consecutive all-green
  runs**. A build that passed once is not enough for timing-sensitive changes.
- **Never commit or push without an explicit "commit and push" instruction**
  from the user. "Looks good" is not that instruction.
- A gate that fails is a blocker. Fix the cause; do not weaken the gate unless
  the policy itself is deliberately changing, and update this file when it is.

## Architecture

```
src/entry.js              document-start boot seam; page admission; public handle
src/kernel/kernel.js      composition root: store + feature list + change fan-out
src/shared/contract.js    build version, hosts, storage key, settings schema
src/shared/runtime.js     Scope, Fan, postTask/delay, logger
src/shared/store.js       sanitized localStorage document + cross-tab adoption
src/shared/dom.js         StyleSheet + element helper
src/shared/style.css      settings-panel stylesheet
src/features/codec.js     MediaSource.isTypeSupported policy
src/features/render.js    CSS-only render-cost cuts
src/features/native.js    standard scrollbars/focus/media/loading attributes
src/features/tamer.js     opt-in setTimeout/setInterval/rAF deferral
src/features/player.js    quality ceiling + hidden-tab pause
src/features/panel.js     shadow-root settings panel + menu command
```

### Page realm is load-bearing

The banner uses `@inject-into page` and grants only the two panel menu commands.
Codec steering must patch the page's `MediaSource`; the tamer must wrap the page's
timer functions. Do not introduce storage, network, or other `GM_*` APIs,
sandbox storage, or a manager-specific shim without revisiting every feature and
both gates. The census allows `GM_registerMenuCommand` and
`GM_unregisterMenuCommand` in `features/panel.js` and nowhere else.

### Menu command

`features/panel.js` registers one Violentmonkey menu command
(**Toggle TubeForge panel**) and unregisters it in `dispose()`. The command is
optional at runtime: the browser fixture and any manager without the grant see
`typeof GM_registerMenuCommand !== "function"` and stay inert. The browser gate
installs a shim so the registration, open/close behavior, and teardown are still
tested.

### Feature contract

Every feature class has `start()`, `apply(config)`, and `dispose()`. `start()` is
called once after the initial `apply()`; `apply()` is called again on every
settings change; `dispose()` runs in reverse feature order on uninstall. A
feature that only reacts to config still needs a no-op `start()`.

`kernel/kernel.js` owns the feature list and the single store subscription. Do
not add per-setting wiring; add a schema row and read it from `apply()`.

### Flat config keys

Settings paths are flat strings (`"codec.h264"`, `"tamer.enabled"`), not nested
objects. Read them as `config["codec.h264"]`. A nested `config.codec.h264` is a
bug; the browser gate catches it as an inert feature.

### Lifetime and scheduling

- Register every event listener with `{ signal: scope.signal }`. There are no
  manual `removeEventListener` pairs; the census forbids them.
- Product code uses `postTask()`/`delay()` from `shared/runtime.js`. Raw
  `setTimeout(`/`setInterval(` are allowed only in `shared/runtime.js` (the
  fallback) and `features/tamer.js` (the wrapper itself).
- Observers and one-shot waits must retire. Do not poll.
- `StyleSheet` owns one `<style>` element per id and removes it on dispose.

### Storage

Only `shared/store.js` touches `localStorage`. The schema in
`shared/contract.js` is the only source of defaults and admitted values. A new
setting is one row there; the settings panel derives its control from the same
row. `store.js` owns the one-time `hud.button` → `panel.button` migration.

### CSS

Render-cost CSS is one generated string in `features/render.js`; native-standard CSS
is one generated string in `features/native.js`; panel CSS is the one imported
stylesheet at `shared/style.css`. The panel sheet uses the PlayerForge
ink vocabulary under `--tf-` tokens: an opaque centered sheet, sticky segmented
tabs with a sliding capsule, a single column of toggle cards and staged option
rows with descriptions. `!important` is confined to those three surfaces. Exclude
`.html5-video-player` and its subtree from UI-only rules.

## Check tool

`node check/run.mjs` runs, in dependency order:

1. **syntax** — `node --check` on every `src/**/*.js`.
2. **flaws** — ESLint plus one isolated Node child per module import.
3. **census** — comment-stripped executable policy:
   - no `eval`, `new Function`, `document.write`, `innerHTML`
   - `GM_*` only the two panel menu commands, only in `features/panel.js`
   - no `removeEventListener`
   - raw timers only in the runtime/tamer seam
   - every `addEventListener` call carries a `signal`
   - `!important` only in the render, native and panel CSS
4. **bundle** — real esbuild build; banner/version/grants/matches; no forbidden
   constructs; CSS companion paired and minified.
5. **browser** — real Firefox 161, real `dist/tubeforge.user.js`, local fixture:
   codec steering, FPS cap, render sheet, settings persistence/rejection, panel,
   menu command, quality ceiling, native-standard surfaces, tamer
   install/cancel/restore, uninstall, non-target page.

`browser` implies `bundle`. Gate-specific commands are in `package.json`.

### Manager realm

`check/lib/gm-realm.mjs` parses the shipped banner and installs only its
`@grant` surface in the page realm before the bundle. `GM_info` plus the two
menu commands is the entire allowed surface; an ungranted API stays
`undefined`, as it does in Violentmonkey when the grant is absent. Menu
commands follow VM 2.50 semantics (caption is the default id, re-registering
an id updates in place, unregister accepts an id or caption). The realm also
records `__gmTest` usage and `__tfErrors`/`__tfConsole` forensics, so a failed
registration or a caught boot error is a gate failure rather than only a
missing panel.

### Browser gate realm rule

The browser gate asserts through `session.probe()`, which installs an indirect
eval **in the page realm**. WebDriver's own script context uses Xray wrappers
around `MediaSource` and timer functions; testing through it would observe
native objects and falsely pass an inert patch. Keep page-realm probing for
anything the script patches. The GM realm is installed through the same seam
for the same reason. The fixture has no CSP; do not reuse this seam against
real YouTube.

### Adding a browser case

Rows come from `check(name, fn)` and should assert a user-visible contract, not
an internal method name. Include a failure note that distinguishes "did not
install" from "installed but did not take effect". Clean up state in the case or
use a fresh document; the session is shared across cases.

## Build

- `esbuild.config.mjs` derives the banner version from `package.json`.
- Output is a deterministic minified IIFE at `dist/tubeforge.user.js`, targeting
  `firefox161`.
- The build rejects a displaced banner, missing grant/match lines, and
  `eval`/`new Function`/`with`/ungranted `GM_*` in the body.
- `dist/tubeforge.css` is the minified panel sheet, written as a companion and
  checked by the bundle gate. The build assumes exactly one imported CSS file.

## Release checklist

1. Bump `package.json` semver.
2. `npm test`; repeat until 2–3 consecutive all-green runs.
3. Verify the banner version and both `dist/` files are what will ship.
4. Summarize the change and wait for an explicit commit-and-push instruction.
