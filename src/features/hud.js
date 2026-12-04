/**
 * The settings HUD: one small launcher, one opaque panel, rendered inside a
 * closed-off shadow root. There is no animation, no backdrop blur and no
 * continuous observer - opening the panel builds its controls once, and config
 * changes are applied by assignment.
 *
 * The panel is generated from SETTINGS. Adding a setting is one schema row; the
 * HUD never grows a second hand-written control list.
 */
import { GROUPS, SETTINGS, VERSION, HUD_HOST_ID } from "../shared/contract.js";
import { Scope } from "../shared/runtime.js";
import { element } from "../shared/dom.js";
import { logger } from "../shared/runtime.js";
import HUD_CSS from "./hud.css";

export class Hud {
  #scope = new Scope();
  #store;
  #config = {};
  #host = null;
  #shadow = null;
  #launcher = null;
  #panel = null;

  constructor({ store }) {
    this.#store = store;
  }

  start() {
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

  #mount() {
    if (this.#host) return;
    const host = document.createElement("div");
    host.id = HUD_HOST_ID;
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = HUD_CSS;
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
    this.#launcher = launcher;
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
        logger.warn("hud", `Rejected setting write for ${path}`);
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
    this.#launcher.setAttribute("aria-expanded", String(open));
  }

  #sync() {
    if (!this.#host) return;
    this.#host.hidden = !this.#config["hud.button"];
    if (this.#host.hidden) this.#setOpen(false);

    for (const input of this.#shadow.querySelectorAll("[data-path]")) {
      const path = input.dataset.path;
      const value = this.#config[path];
      if (input instanceof HTMLSelectElement) input.value = value;
      else if (input instanceof HTMLInputElement) input.checked = Boolean(value);
    }
  }

  dispose() {
    this.#scope.dispose();
    this.#host?.remove();
    this.#host = null;
    this.#shadow = null;
  }
}
