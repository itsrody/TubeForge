/**
 * The settings panel: one small launcher, one opaque panel, rendered inside a
 * closed-off shadow root. There is no animation, no backdrop blur and no
 * continuous observer - opening the panel builds its controls once, and config
 * changes are applied by assignment.
 *
 * The panel is generated from SETTINGS. Adding a setting is one schema row; the
 * panel never grows a second hand-written control list.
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

export class Panel {
  #scope = new Scope();
  #store;
  #config = {};
  #host = null;
  #shadow = null;
  #panel = null;
  #menuId = null;
  #pendingOpen = false;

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
      this.#host.hidden = false;
      this.#setOpen(true);
      return;
    }
    this.#setOpen(false);
    this.#host.hidden = !this.#config["panel.button"];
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

    const launcher = element("button", {
      class: "tf-launcher",
      type: "button",
      title: "TubeForge settings",
      "aria-label": "TubeForge settings",
      "aria-expanded": "false",
      text: "TF"
    });

    const panel = element("div", {
      class: "tf-panel",
      role: "dialog",
      "aria-label": "TubeForge settings"
    });
    panel.hidden = true;

    const close = element("button", {
      class: "tf-close",
      type: "button",
      "aria-label": "Close TubeForge settings",
      text: "×"
    });
    const head = element("div", { class: "tf-head" }, [
      element("h2", { class: "tf-title", text: "TubeForge" }),
      element("span", { class: "tf-version", text: VERSION }),
      close
    ]);
    panel.append(head);

    for (const group of GROUPS) {
      const rows = SETTINGS.filter((row) => row.group === group);
      if (rows.length === 0) continue;
      const section = element("section", { class: "tf-group" });
      section.append(element("h3", { class: "tf-group-title", text: group }));
      for (const row of rows) section.append(this.#control(row));
      panel.append(section);
    }

    const reset = element("button", {
      class: "tf-reset",
      type: "button",
      text: "Reset defaults"
    });
    panel.append(element("div", { class: "tf-foot" }, [reset]));

    shadow.append(launcher, panel);
    document.body.append(host);

    this.#host = host;
    this.#shadow = shadow;
    this.#panel = panel;

    launcher.addEventListener("click", () => this.#toggle(), { signal: this.#scope.signal });
    close.addEventListener("click", () => this.#setOpen(false), { signal: this.#scope.signal });
    reset.addEventListener("click", () => this.#store.reset(), { signal: this.#scope.signal });

    panel.addEventListener("change", (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const path = target.dataset.path;
      if (!path) return;
      const value = target instanceof HTMLSelectElement ? target.value : target.checked;
      if (!this.#store.set(path, value)) {
        logger.warn("panel", `Rejected setting write for ${path}`);
        this.#sync();
      }
    }, { signal: this.#scope.signal });

    document.addEventListener("click", (event) => {
      if (this.#panel.hidden) return;
      if (event.composedPath().includes(this.#host)) return;
      this.#setOpen(false);
    }, { capture: true, signal: this.#scope.signal });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !this.#panel.hidden) this.#setOpen(false);
    }, { signal: this.#scope.signal });

    this.#sync();
    if (this.#pendingOpen) {
      this.#pendingOpen = false;
      this.#host.hidden = false;
      this.#setOpen(true);
    }
  }

  #control(row) {
    const label = element("label", { class: "tf-row" });
    if (row.type === "boolean") {
      const input = element("input", { class: "tf-check", type: "checkbox" });
      input.dataset.path = row.path;
      label.append(input, element("span", { class: "tf-label" }, [
        element("span", { class: "tf-name", text: row.label }),
        element("span", { class: "tf-hint", text: row.hint })
      ]));
      return label;
    }

    const select = element("select", { class: "tf-select" });
    select.dataset.path = row.path;
    for (const value of row.values) {
      select.append(element("option", { value, text: value }));
    }
    label.append(document.createTextNode(" "), element("span", { class: "tf-label" }, [
      element("span", { class: "tf-name", text: row.label }),
      element("span", { class: "tf-hint", text: row.hint }),
      select
    ]));
    return label;
  }

  #toggle() {
    this.#setOpen(this.#panel.hidden);
  }

  #setOpen(open) {
    this.#panel.hidden = !open;
    const launcher = this.#shadow.querySelector(".tf-launcher");
    launcher?.setAttribute("aria-expanded", String(open));
  }

  #sync() {
    if (!this.#host) return;
    this.#host.hidden = !this.#config["panel.button"];
    if (this.#host.hidden) this.#setOpen(false);

    for (const input of this.#shadow.querySelectorAll("[data-path]")) {
      const path = input.dataset.path;
      const value = this.#config[path];
      if (input instanceof HTMLSelectElement) input.value = value;
      else if (input instanceof HTMLInputElement) input.checked = Boolean(value);
    }
  }

  dispose() {
    this.#unregisterMenu();
    this.#scope.dispose();
    this.#host?.remove();
    this.#host = null;
    this.#shadow = null;
    this.#panel = null;
  }
}
