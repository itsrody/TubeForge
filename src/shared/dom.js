/**
 * DOM helpers with no feature knowledge.
 *
 * StyleSheet owns one `<style>` element per id. Feature code calls set() with
 * the complete sheet; the element is created once, updated only when the text
 * actually changed, and removed on teardown. There is no class toggling and no
 * per-node style writing - one stylesheet is the whole render-cost surface.
 */
export class StyleSheet {
  #id;
  #signal = null;
  #element = null;
  #pending = null;
  #waiting = false;

  constructor(id, { signal } = {}) {
    this.#id = id;
    this.#signal = signal ?? null;
  }

  set(css) {
    const host = document.head || document.documentElement;
    if (!host) {
      // document-start is usually late enough for documentElement, but not
      // guaranteed. Hold the latest text and let the first parsed root mount
      // it; no polling timer is bought for this one-shot wait.
      this.#pending = css;
      if (this.#waiting) return;
      this.#waiting = true;
      document.addEventListener("readystatechange", () => {
        this.#waiting = false;
        if (document.head || document.documentElement) this.set(this.#pending ?? "");
      }, { once: true, signal: this.#signal });
      return;
    }
    if (!this.#element || !this.#element.isConnected) {
      this.#element = document.createElement("style");
      this.#element.id = this.#id;
      host.appendChild(this.#element);
    }
    if (this.#element.textContent !== css) this.#element.textContent = css;
  }

  remove() {
    this.#element?.remove();
    this.#element = null;
  }
}

/** Assign properties onto an element without innerHTML. */
export function element(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else node.setAttribute(key, value);
  }
  for (const child of children) node.appendChild(child);
  return node;
}
