# TubeForge

Firefox 161+ YouTube performance userscript. It steers YouTube toward H.264 so
VP9/AV1 software decode stops eating the CPU, trims rendering work that the
page does not need, and offers opt-in Firefox-native and scheduler-tamer
switches for pages that still spend too much time in timers.

TubeForge runs in the page realm (`@inject-into page`) because codec steering
patches `MediaSource.isTypeSupported` and the tamer patches the page's own timer
functions. Its only userscript-manager APIs are the two menu-command grants used
by the settings panel. It has no remote calls, no analytics, and no manager
storage APIs.

## Install

1. Install [Violentmonkey](https://violentmonkey.github.io/) in Firefox.
2. Open `dist/tubeforge.user.js` (or the raw URL from the script header) and
   confirm the install.
3. Open YouTube. The gear button in the lower-left corner opens settings. The
   Violentmonkey toolbar menu also has **Toggle TubeForge panel**, which works
   even if the launcher is hidden.

The script targets Firefox **stable 161 and newer**. It is tested against a
real Firefox 161 session by `npm test`.

## What it does

### Codec steering (default on)

YouTube probes `MediaSource.isTypeSupported` before choosing a stream. TubeForge
answers "no" to VP8/VP9/AV1 types, which makes the player select H.264. On most
machines H.264 is hardware-assisted while VP9/AV1 fall back to software decode.

Safety rail: the native H.264 probe runs first. If the browser cannot decode
H.264, codec steering disables itself for the session instead of leaving the
player with no codec.

Trade-off: YouTube usually caps H.264 at 1080p. If you need 1440p/4K, turn this
off in the settings panel.

### Rendering cuts (default on)

A single stylesheet, outside the player subtree:

- non-player animation and transition durations collapse to 1 ms
- backdrop blur is removed
- box/text shadows are removed
- feed cards and comments get `content-visibility: auto`, so Firefox can skip
  off-screen layout and paint

The player subtree is deliberately excluded: control animations, scrubber
transitions and caption shadows are interaction feedback, not decoration.

### Scheduler tamer (default off)

Inspired by CY Fung's Web CPU Tamer. When enabled, callbacks scheduled through
`setTimeout`/`setInterval` (and optionally `requestAnimationFrame`) are deferred
past the current rendering turn through a `MessageChannel` task. Cancellation
remains exact: `clearTimeout`/`clearInterval`/`cancelAnimationFrame` delete the
tracked id before delegating to the native function, so a deferred callback
whose id is gone never runs.

This changes page timing globally, so it is opt-in. The rAF switch is a second
opt-in inside the tamer; it forwards an adjusted timestamp so delta-based
animations do not see time move backwards.

### Firefox-native standards (default off)

An opt-in preference for the platform's own primitives instead of YouTube's
custom substitutes. It is CSS and standard attributes only; no page event is
intercepted, so every switch is exactly reversible.

- **Native scrollbars**: browser scrollbar width/colors and document overscroll.
- **Native controls & focus**: standard form widgets, `:focus-visible` rings,
  `::selection` system colors and `forced-colors` support.
- **Native media surface**: removes `disablepictureinpicture`,
  `disableremoteplayback` and the non-standard `controlslist` so Firefox owns
  PiP and remote playback. `controls` is never added; YouTube's controls remain.
- **Standard loading & motion**: `loading="lazy"` / `decoding="async"` on
  off-player images, plus `prefers-reduced-motion` CSS.

Restoring the native context menu and standard keyboard shortcuts would require
intercepting page events, so it is deliberately not part of this feature.

### Player preferences (default off)

- a maximum quality ceiling (`720p` … `2160p`, or `auto`)
- pause all videos when the document becomes hidden

### Settings panel

A centered ink sheet in a closed shadow root, styled after PlayerForge's panel:
an opaque charcoal surface with a hairline edge, a sticky segmented tab strip
with a sliding capsule, toggle cards, staged option sliders, a pointer shield
behind the sheet, Escape/outside-click dismissal and focus return. Every paint
value comes from a `--tf-` token on the panel host, so the theme is one edit.

Three tabs - **Playback**, **Rendering** and **Advanced** - hold the settings in
a single column, with each option's description directly beneath its control.
The tabs and controls are generated from the same schema that validates storage,
so there is no second hand-written settings list. Settings live in
YouTube-origin `localStorage` under `tubeforge:config:v1` and are validated
against the schema on every read.

The Violentmonkey toolbar menu exposes one command, **Toggle TubeForge panel**,
which opens or closes the same panel. It is an alternative to the launcher and
still works when **Show settings launcher** is turned off. The command is
unregistered on uninstall.

## Debugging

Open `https://www.youtube.com/#tf-debug` to enable the console logger. The
public handle is always available:

```js
TubeForge.version           // installed version
TubeForge.config            // sanitized config snapshot
TubeForge.set("codec.h264", false)
TubeForge.get("codec.h264")
TubeForge.reset()
TubeForge.uninstall()       // restores MediaSource and timers, removes UI and menu command
```

`window.TubeForge` is frozen and non-configurable. A second injection is
ignored.

## Development

Requires Node `>=22.15`.

```sh
npm install
npm run build          # minified dist/tubeforge.user.js + dist/tubeforge.css
npm run dev            # esbuild watch (minified)
npm run lint
npm test               # all check gates
```

Single gates:

```sh
node check/run.mjs syntax
node check/run.mjs flaws
node check/run.mjs census
node check/run.mjs bundle
node check/run.mjs browser   # implies bundle; launches real Firefox
```

The browser gate needs Firefox and geckodriver. It discovers
`/Applications/Firefox.app`, `FIREFOX_PATH`, Homebrew's geckodriver,
`GECKODRIVER_PATH`, or Selenium Manager. The checked bundle is the real
`dist/tubeforge.user.js`, injected into a local YouTube-shaped fixture.

## Source layout

```
src/
  entry.js              boot seam, page admission, frozen public handle
  kernel/kernel.js      composition root and feature lifetime
  shared/
    contract.js         hosts, storage key, settings schema, version
    runtime.js          Scope, Fan, scheduler façade, logger
    store.js            sanitized localStorage config + change fan-out
    dom.js              StyleSheet and element helpers
    style.css           settings-panel stylesheet
  features/
    codec.js            MediaSource.isTypeSupported policy
    render.js           CSS-only render-cost cuts
    native.js           standard scrollbars/focus/media/loading
    tamer.js            opt-in timer/rAF deferral
    player.js           quality ceiling, hidden-tab pause
    panel.js            shadow-root settings panel + menu command
check/
  run.mjs               gate runner
  stages/               syntax, flaws, census, bundle, browser
  lib/                  Firefox session, GM realm, fixture, reporting, pools
```

## Performance notes

- H.264 steering is the big win on machines without hardware VP9/AV1 decode.
- CSS cuts reduce compositing and layout cost; the effect is largest on feed
  pages and comment-heavy watch pages.
- The tamer is a behavior change. Measure before leaving it on; if the player
  feels wrong, turn it off. Its timer and rAF switches are independent.
- `player.pauseHidden` is off by default because Firefox and YouTube already
  handle background playback in some configurations.

## License

MIT. See [LICENSE](LICENSE).
