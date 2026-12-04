/**
 * The settings panel: one compact launcher and one centered ink sheet in a
 * closed-off shadow root. The layout, tokens and interaction vocabulary follow
 * PlayerForge's panel - a sticky segmented tab strip, a sliding capsule,
 * toggle cards, staged option sliders, a backdrop and per-open dismissal.
 *
 * The panel is generated from SETTINGS: one tab per group, one control per
 * schema row. Adding a setting is one schema edit, never a second control
 * list.
 *
 * This module is the only place that touches a userscript-manager API:
 * `GM_registerMenuCommand`/`GM_unregisterMenuCommand` provide a Violentmonkey
 * popup command that toggles the panel. The command is optional: the browser
 * fixture, and any manager without the grant, simply skips it.
 */
import { GROUPS, SETTINGS, VERSION, PANEL_HOST_ID } from "../shared/contract.js";
import { Scope, logger } from "../shared/runtime.js";
import { element } from "../shared/dom.js";
import PANEL_CSS from "../shared/style.css";

const MENU_CAPTION = "Toggle TubeForge panel";
const SVG_NS = "http://www.w3.org/2000/svg";
const TAB_NAV_KEYS = new Set(["ArrowLeft", "ArrowRight", "Home", "End"]);

/** Paths borrowed from PlayerForge's icon vocabulary. */
const ICON_PATHS = Object.freeze({
  captions: "M21.3 1.3q1.1 0 1.9 0.8T24 4v16q0 1.1-0.8 1.9T21.3 22.7H2.7q-1.1 0-1.9-0.8T0 20V4q0-1.1 0.8-1.9T2.7 1.3h18.6zM10.7 10.7v-1.4q0-0.5-0.4-0.9T9.3 8H5.3q-0.5 0-0.9 0.4T4 9.3v5.4q0 0.5 0.4 0.9T5.3 16H9.3q0.6 0 1-0.4T10.7 14.6v-1.4H8.6v0.7H6v-4h2.6v0.7h2.1zm9.3 0v-1.4q0-0.5-0.4-0.9T18.7 8h-4q-0.6 0-1 0.4T13.3 9.3v5.4q0 0.5 0.4 0.9T14.7 16H18.7q0.5 0 0.9-0.4T20 14.6v-1.4h-2.1v0.7h-2.7v-4h2.7v0.7h2.1z",
  color: "M3.839 5.858c2.94-3.916 9.03-5.055 13.364-2.36c4.28 2.66 5.854 7.777 4.1 12.577c-1.655 4.533-6.016 6.328-9.159 4.048c-1.177-.854-1.634-1.925-1.854-3.664l-.106-.987l-.045-.398c-.123-.934-.311-1.352-.705-1.572c-.535-.298-.892-.305-1.595-.033l-.351.146l-.179.078c-1.014.44-1.688.595-2.541.416l-.2-.047l-.164-.047c-2.789-.864-3.202-4.647-.565-8.157Zm12.928 4.722a1.25 1.25 0 1 0 2.415-.647a1.25 1.25 0 0 0-2.415.647Zm.495 3.488a1.25 1.25 0 1 0 2.414-.647a1.25 1.25 0 0 0-2.414.647Zm-2.474-6.491a1.25 1.25 0 1 0 2.415-.647a1.25 1.25 0 0 0-2.415.647Zm-.028 8.998a1.25 1.25 0 1 0 2.415-.647a1.25 1.25 0 1 0 2.415.647Zm-3.497-9.97a1.25 1.25 0 1 0 2.415-.646a1.25 1.25 0 0 0 2.415.646Z",
  reload: "M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z",
  play: "M133 440a35.37 35.37 0 0 1-17.5-4.67c-12-6.8-19.46-20-19.46-34.33V111c0-14.37 7.46-27.53 19.46-34.33a35.13 35.13 0 0 1 35.77.45l247.85 148.36a36 36 0 0 1 0 61l-247.89 148.4A35.5 35.5 0 0 1 133 440Z",
  settings: "M19.14 12.94c.04-.3.06-.61.06-.94s-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54A.48.48 0 0 0 14.1 2h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.56-1.62.94l-2.39-.96a.49.49 0 0 0-.59.22L2.9 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.07.63-.07.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6a3.6 3.6 0 1 1 0-7.2 3.6 3.6 0 0 1 0 7.2z"
});

const GROUP_ICONS = Object.freeze({
  Codec: "captions",
  Rendering: "color",
  Scheduler: "reload",
  Player: "play",
  Interface: "settings"
});

/** Detached SVG icon built with DOM APIs; no HTML sink is involved. */
function icon(name) {
  const data = ICON_PATHS[name];
  if (!data) return null;
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "tf-icon");
  svg.setAttribute("viewBox", name === "play" ? "0 0 512 512" : "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("fill", "currentColor");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", data);
  svg.appendChild(path);
  return svg;
}

export class Panel {
  #scope = new Scope();
  #store;
  #config = {};
  #host = null;
  #panel = null;
  #launcher = null;
  #backdrop = null;
  #tabList = null;
  #body = null;
  #closeButton = null;
  #capsule = null;
  #tabResize = null;
  #sections = new Map();
  #controls = new Map();
  #active = null;
  #tabCount = 0;
  #menuId = null;
  #pendingOpen = false;
  #returnFocus = null;
  #dismissScope = null;
  #closeWatcher = null;

  constructor({ store }) {
    this.#store = store;
  }

  start() {
    this.#registerMenu();
    if (document.body) {
      this.#mount();
      return;
    }
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => this.#mount(), {
        once: true,
        signal: this.#scope.signal
      });
    } else {
      this.#mount();
    }
  }

  apply(config) {
    this.#config = config;
    if (this.#host) this.#sync();
  }

  /** Menu entry point. Opens even when the launcher is hidden by config. */
  toggle() {
    if (!this.#host) {
      this.#pendingOpen = !this.#pendingOpen;
      if (this.#pendingOpen && document.body) this.#mount();
      return;
    }
    if (this.#panel.hidden) {
      this.#open();
    } else {
      this.#close();
    }
  }

  #registerMenu() {
    if (typeof GM_registerMenuCommand !== "function") return;
    try {
      this.#menuId = GM_registerMenuCommand(
        MENU_CAPTION,
        () => this.toggle(),
        { title: "Open or close the TubeForge settings panel" }
      );
    } catch (err) {
      logger.warn("panel", "Could not register the userscript menu command", err);
    }
  }

  #unregisterMenu() {
    if (this.#menuId == null) return;
    const id = this.#menuId;
    this.#menuId = null;
    if (typeof GM_unregisterMenuCommand !== "function") return;
    try {
      GM_unregisterMenuCommand(id);
    } catch (err) {
      logger.warn("panel", "Could not unregister the userscript menu command", err);
    }
  }

  #mount() {
    if (this.#host) return;
    const host = document.createElement("div");
    host.id = PANEL_HOST_ID;
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = PANEL_CSS;
    shadow.append(style);

    const backdrop = element("div", { class: "tf-panel-backdrop", "aria-hidden": "true" });
    const launcher = element("button", {
      class: "tf-launcher",
      type: "button",
      title: "TubeForge settings",
      "aria-label": "TubeForge settings",
      "aria-expanded": "false"
    });
    const gear = icon("settings");
    if (gear) launcher.append(gear);

    const panel = element("div", {
      class: "tf-panel",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": "TubeForge settings"
    });
    panel.hidden = true;

    const head = element("div", { class: "tf-panel-header" });
    const tabList = element("div", {
      class: "tf-panel-tabs",
      role: "tablist",
      "aria-label": "TubeForge sections"
    });
    this.#capsule = element("div", { class: "tf-tab-capsule", "aria-hidden": "true" });
    tabList.append(this.#capsule);
    const close = element("button", {
      class: "tf-panel-close",
      type: "button",
      title: "Close",
      "aria-label": "Close panel",
      text: "✕"
    });
    head.append(tabList, close);

    const body = element("div", { class: "tf-panel-body" });
    panel.append(head, body);
    shadow.append(backdrop, launcher, panel);
    document.body.append(host);

    this.#host = host;
    this.#panel = panel;
    this.#launcher = launcher;
    this.#backdrop = backdrop;
    this.#tabList = tabList;
    this.#body = body;
    this.#closeButton = close;

    this.#buildSections();
    this.#bindEvents();
    this.#sync();

    if (this.#pendingOpen) {
      this.#pendingOpen = false;
      this.#open();
    }
  }

  #buildSections() {
    for (const group of GROUPS) {
      const rows = SETTINGS.filter((row) => row.group === group);
      if (rows.length === 0) continue;
      const index = ++this.#tabCount;
      const section = element("div", {
        class: "tf-panel-section",
        id: `tf-panel-section-${index}`,
        role: "tabpanel"
      });
      section.hidden = true;
      section.append(element("div", { class: "tf-panel-section-head" }, [
        element("span", { class: "tf-panel-label", text: group })
      ]));
      const grid = element("div", { class: "tf-panel-grid" });
      for (const row of rows) grid.append(this.#control(row));
      section.append(grid);
      if (group === "Interface") section.append(this.#footer());
      this.#body.append(section);

      const tab = element("button", {
        class: "tf-panel-tab",
        id: `tf-panel-tab-${index}`,
        type: "button",
        role: "tab",
        "aria-selected": "false",
        "aria-controls": section.id
      });
      tab.tabIndex = -1;
      tab.dataset.title = group;
      const glyph = icon(GROUP_ICONS[group]);
      if (glyph) tab.append(glyph);
      tab.append(element("span", { class: "tf-tab-label", text: group }));
      section.setAttribute("aria-labelledby", tab.id);
      tab.addEventListener("click", () => this.#activate(section), { signal: this.#scope.signal });
      this.#tabList.append(tab);
      this.#sections.set(section, tab);
      if (!this.#active) this.#activate(section);
    }

    this.#tabResize = new ResizeObserver(() => {
      if (!this.#panel.hidden) this.#moveCapsule();
    });
    this.#tabResize.observe(this.#tabList);
  }

  #footer() {
    const reset = element("button", {
      class: "tf-btn",
      type: "button",
      text: "Reset defaults"
    });
    reset.addEventListener("click", () => this.#store.reset(), { signal: this.#scope.signal });
    return element("div", { class: "tf-panel-foot" }, [
      element("span", { class: "tf-version", text: `TubeForge ${VERSION}` }),
      reset
    ]);
  }

  #control(row) {
    if (row.type === "boolean") {
      const cell = element("div", { class: "tf-panel-cell" });
      const label = element("label", { class: "tf-settings-toggle", title: row.hint });
      const input = element("input", { class: "tf-check", type: "checkbox" });
      input.dataset.path = row.path;
      input.setAttribute("aria-label", row.label);
      label.append(input, element("span", { class: "tf-toggle-label", text: row.label }));
      cell.append(label, element("div", { class: "tf-panel-hint", text: row.hint }));
      this.#controls.set(row.path, { type: "boolean", input });
      return cell;
    }

    const cell = element("div", { class: "tf-panel-cell tf-options-cell" });
    const label = element("span", { class: "tf-panel-label", text: row.label });
    const stage = element("div", { class: "tf-stage" });
    const slider = element("input", {
      class: "tf-slider",
      type: "range",
      min: "0",
      max: String(row.values.length - 1),
      step: "1"
    });
    slider.dataset.path = row.path;
    slider.setAttribute("aria-label", row.label);
    stage.append(slider);
    const hint = element("span", { class: "tf-options-hint" });
    cell.append(label, stage, hint);
    const sync = (value) => {
      const index = Math.max(0, row.values.indexOf(value));
      const chosen = row.values[index];
      slider.value = String(index);
      hint.textContent = chosen;
      slider.setAttribute("aria-valuetext", chosen);
    };
    sync(row.default);
    this.#controls.set(row.path, { type: "enum", sync, values: row.values });
    return cell;
  }

  #bindEvents() {
    const { signal } = this.#scope;
    this.#launcher.addEventListener("click", () => this.toggle(), { signal });
    this.#closeButton.addEventListener("click", () => this.#close(), { signal });
    this.#backdrop.addEventListener("pointerdown", (event) => {
      event.stopPropagation();
      this.#close();
    }, { signal });

    for (const type of ["pointerdown", "pointerup", "click"]) {
      this.#panel.addEventListener(type, (event) => {
        event.stopPropagation();
      }, { signal, passive: true });
    }

    const onControl = (event) => this.#onControl(event);
    this.#body.addEventListener("input", onControl, { signal });
    this.#body.addEventListener("change", onControl, { signal });

    this.#tabList.addEventListener("keydown", (event) => {
      if (!TAB_NAV_KEYS.has(event.key)) return;
      const tabs = this.#tabList.querySelectorAll(".tf-panel-tab");
      if (!tabs.length) return;
      const active = this.#deepActive();
      let index = -1;
      for (let i = 0; i < tabs.length; i++) {
        if (tabs[i] === active) {
          index = i;
          break;
        }
      }
      if (index === -1) return;
      event.preventDefault();
      if (event.key === "ArrowLeft") index = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === "ArrowRight") index = (index + 1) % tabs.length;
      else if (event.key === "Home") index = 0;
      else index = tabs.length - 1;
      tabs[index].focus();
      for (const [section, tab] of this.#sections) {
        if (tab === tabs[index]) {
          this.#activate(section);
          break;
        }
      }
    }, { signal });
  }

  #onControl(event) {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    const path = target.dataset.path;
    if (!path) return;
    let value;
    if (target.type === "checkbox") {
      value = target.checked;
    } else if (target.type === "range") {
      value = this.#controls.get(path)?.values[Number(target.value)];
    }
    if (value === undefined) return;
    if (!this.#store.set(path, value)) {
      logger.warn("panel", `Rejected setting write for ${path}`);
      this.#sync();
    }
  }

  #activate(section) {
    const prev = this.#active;
    if (prev === section) return;
    if (prev) {
      prev.hidden = true;
      const prevTab = this.#sections.get(prev);
      if (prevTab) {
        prevTab.classList.remove("tf-panel-tab-active");
        prevTab.setAttribute("aria-selected", "false");
        prevTab.tabIndex = -1;
      }
    }
    section.hidden = false;
    const tab = this.#sections.get(section);
    if (tab) {
      tab.classList.add("tf-panel-tab-active");
      tab.setAttribute("aria-selected", "true");
      tab.tabIndex = 0;
    }
    this.#active = section;
    this.#moveCapsule();
  }

  #moveCapsule() {
    if (!this.#capsule) return;
    const tab = this.#sections.get(this.#active);
    if (!tab || !tab.isConnected) return;
    const width = tab.offsetWidth;
    if (width > 0) {
      this.#capsule.style.width = `${width}px`;
      this.#capsule.style.translate = `${tab.offsetLeft}px 0`;
    }
  }

  #focusFallback() {
    return this.#tabList.querySelector(".tf-panel-tab-active") || this.#closeButton;
  }

  #deepActive() {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    return active;
  }

  #open() {
    if (!this.#panel || !this.#panel.hidden || this.#scope.disposed) return;
    this.#returnFocus = this.#deepActive();
    this.#armDismissal();
    this.#flip(true);
  }

  #close() {
    if (!this.#panel || this.#panel.hidden || this.#scope.disposed) return;
    const opener = this.#returnFocus;
    this.#returnFocus = null;
    const hadFocus = this.#panel.contains(this.#deepActive());
    this.#flip(false);
    this.#teardownDismissal();
    if (hadFocus) {
      const live = opener && opener !== document.body
        && opener !== document.documentElement && opener.isConnected;
      if (live) opener.focus();
      else this.#launcher.focus();
    }
  }

  /** One synchronous state flip; CSS owns the fade/slide between the two. */
  #flip(open) {
    this.#panel.hidden = !open;
    this.#backdrop.hidden = !open;
    this.#launcher.setAttribute("aria-expanded", String(open));
    if (open) {
      this.#moveCapsule();
      this.#focusFallback()?.focus();
    }
  }

  #armDismissal() {
    if (this.#dismissScope || this.#scope.disposed) return;
    this.#dismissScope = new AbortController();
    const { signal } = this.#dismissScope;
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") this.#close();
    }, { signal });
    document.addEventListener("pointerdown", (event) => {
      if (event.target === this.#host) return;
      this.#close();
    }, { signal, capture: true, passive: true });
    document.addEventListener("focusin", (event) => {
      if (event.target !== this.#host && !this.#host.contains(event.target)) {
        this.#focusFallback()?.focus();
      }
    }, { signal });
    if (typeof CloseWatcher === "function") {
      try {
        this.#closeWatcher = new CloseWatcher();
        this.#closeWatcher.addEventListener("close", () => this.#close(), { signal });
      } catch {
        this.#closeWatcher = null;
      }
    }
  }

  #teardownDismissal() {
    const watcher = this.#closeWatcher;
    const scope = this.#dismissScope;
    this.#closeWatcher = null;
    this.#dismissScope = null;
    watcher?.close();
    scope?.abort();
  }

  #sync() {
    if (!this.#host) return;
    this.#launcher.hidden = !this.#config["panel.button"];
    for (const [path, record] of this.#controls) {
      const value = this.#config[path];
      if (record.type === "boolean") record.input.checked = Boolean(value);
      else record.sync(value);
    }
  }

  dispose() {
    this.#unregisterMenu();
    this.#teardownDismissal();
    this.#scope.dispose();
    this.#tabResize?.disconnect();
    this.#tabResize = null;
    this.#host?.remove();
    this.#host = null;
    this.#panel = null;
    this.#sections.clear();
    this.#controls.clear();
    this.#active = null;
  }
}
