// Keyboard and screen-reader polish (lab w7): browser chords pass through, keyboard zoom/pan is announced.
import { describe, expect, it, vi } from "vitest";
import { line } from "../src/charts/line.js";
import { zoom } from "../src/features/zoom.js";
import { legend } from "../src/features/chrome.js";
import { brush } from "../src/features/brush.js";

class FakeEl {
  children: FakeEl[] = [];
  parentNode: FakeEl | null = null;
  attrs = new Map<string, string>();
  listeners = new Map<string, Set<(e: unknown) => void>>();
  textContent: string | null = "";
  style: Record<string, string> = {};
  id = "";
  type = "";
  hidden = false;
  disabled = false;
  tabIndex = -1;
  isConnected = true;
  localName: string;
  removedCount = 0;
  clientWidth: number;
  clientHeight: number;
  constructor(
    readonly tagName: string,
    readonly ownerDocument: FakeDoc,
    w = 640,
    h = 320,
  ) {
    this.localName = tagName.toLowerCase();
    this.clientWidth = w;
    this.clientHeight = h;
  }
  get className(): string {
    return this.attrs.get("class") ?? "";
  }
  set className(v: string) {
    this.attrs.set("class", v);
  }
  get parentElement(): FakeEl | null {
    return this.parentNode;
  }
  get lastElementChild(): FakeEl | null {
    return this.children[this.children.length - 1] ?? null;
  }
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, String(v));
    if (k === "id") this.id = String(v);
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  hasAttribute(k: string): boolean {
    return this.attrs.has(k);
  }
  removeAttribute(k: string): void {
    this.attrs.delete(k);
  }
  append(...nodes: FakeEl[]): void {
    for (const n of nodes) {
      if (n.parentNode) n.remove();
      n.parentNode = this;
      this.children.push(n);
    }
  }
  appendChild(n: FakeEl): FakeEl {
    this.append(n);
    return n;
  }
  insertBefore(n: FakeEl, ref: FakeEl | null): FakeEl {
    if (n.parentNode) n.remove();
    n.parentNode = this;
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i < 0) this.children.push(n);
    else this.children.splice(i, 0, n);
    return n;
  }
  replaceChildren(...nodes: FakeEl[]): void {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }
  remove(): void {
    if (this.parentNode) {
      this.removedCount++;
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      this.parentNode = null;
    }
  }
  getBoundingClientRect() {
    return {
      left: 0,
      top: 0,
      width: this.clientWidth,
      height: this.clientHeight,
      right: this.clientWidth,
      bottom: this.clientHeight,
    };
  }
  addEventListener(t: string, l: (e: unknown) => void): void {
    let s = this.listeners.get(t);
    if (!s) this.listeners.set(t, (s = new Set()));
    s.add(l);
  }
  removeEventListener(t: string, l: (e: unknown) => void): void {
    this.listeners.get(t)?.delete(l);
  }
  dispatch(t: string, ev: Record<string, unknown> = {}): void {
    const e = { type: t, preventDefault() {}, ...ev };
    for (const l of [...(this.listeners.get(t) ?? [])]) {
      if (typeof l === "function") l(e);
      else (l as { handleEvent(x: unknown): void }).handleEvent(e);
    }
  }
  focus(): void {
    this.ownerDocument.activeElement = this;
  }
  queryAll(pred: (el: FakeEl) => boolean, out: FakeEl[] = []): FakeEl[] {
    for (const c of this.children) {
      if (pred(c)) out.push(c);
      c.queryAll(pred, out);
    }
    return out;
  }
}

class FakeDoc {
  documentElement: FakeEl;
  activeElement: FakeEl | null = null;
  roCount = 0;
  observed = new Set<FakeEl>();
  defaultView: Record<string, unknown>;
  constructor() {
    this.documentElement = new FakeEl("html", this);
    const doc = this;
    this.defaultView = {
      devicePixelRatio: 1,
      getComputedStyle: () => ({
        getPropertyValue: (n: string) => (n === "--axylo-stylesheet" ? "1" : ""),
      }),
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      ResizeObserver: class {
        constructor(_cb: unknown) {
          doc.roCount++;
        }
        observe(t: FakeEl) {
          doc.observed.add(t);
        }
        unobserve(t: FakeEl) {
          doc.observed.delete(t);
        }
        disconnect() {
          doc.roCount--;
        }
      },
      MutationObserver: class {
        observe() {}
        disconnect() {}
      },
    };
  }
  createElement(tag: string, w = 640, h = 320): FakeEl {
    return new FakeEl(tag, this, w, h);
  }
  createElementNS(_ns: string, tag: string): FakeEl {
    return new FakeEl(tag, this);
  }
}

const data = {
  x: [0, 10, 20, 30, 40],
  series: [
    { name: "a", values: [1, 2, 3, 4, 5] },
    { name: "b", values: [5, 4, 3, 2, 1] },
  ],
};
const liveOf = (host: FakeEl) => host.queryAll((n) => n.getAttribute("aria-live") === "polite")[0]!;

describe("w7: keyboard chords belong to the browser", () => {
  it("zoom keys leave Ctrl/Meta +/-/0 to the browser's page zoom", async () => {
    const doc = new FakeDoc();
    const host = doc.createElement("div");
    const c = line(
      host as unknown as HTMLElement,
      { data, xDomain: [10, 30] },
      { size: { width: 640, height: 320 }, features: [zoom()] },
    );
    await c.ready;
    const svg = host.queryAll((n) => n.localName === "svg")[0]!;
    svg.focus();
    for (const mod of ["ctrlKey", "metaKey", "altKey"])
      for (const key of ["+", "=", "-", "0"]) {
        const preventDefault = vi.fn();
        svg.dispatch("keydown", { key, [mod]: true, preventDefault });
        expect(preventDefault).not.toHaveBeenCalled();
      }
    expect(c.zoom.domain() ?? [10, 30]).toEqual([10, 30]);
    c.destroy();
  });

  it("legend roving focus ignores Alt/Ctrl/Meta arrows", async () => {
    const doc = new FakeDoc();
    const host = doc.createElement("div");
    const c = line(
      host as unknown as HTMLElement,
      { data },
      { size: { width: 640, height: 320 }, features: [legend()] },
    );
    await c.ready;
    const box = host.queryAll((n) =>
      (n.getAttribute("class") ?? "").split(" ").includes("axylo-legend"),
    )[0]!;
    const [first, second] = box.children as unknown as [
      HTMLButtonElement & FakeEl,
      HTMLButtonElement & FakeEl,
    ];
    expect(first.tabIndex).toBe(0);
    const preventDefault = vi.fn();
    box.dispatch("keydown", { key: "ArrowRight", altKey: true, target: first, preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(first.tabIndex).toBe(0);
    box.dispatch("keydown", { key: "ArrowRight", target: first });
    expect(second.tabIndex).toBe(0);
    expect(doc.activeElement).toBe(second);
    c.destroy();
  });
});

describe("w7: keyboard zoom and pan are announced", () => {
  it("writes each keyboard view change to the chart's polite live region", async () => {
    const doc = new FakeDoc();
    const host = doc.createElement("div");
    const c = line(
      host as unknown as HTMLElement,
      { data, xDomain: [10, 30] },
      { size: { width: 640, height: 320 }, features: [zoom()] },
    );
    await c.ready;
    const svg = host.queryAll((n) => n.localName === "svg")[0]!;
    const live = liveOf(host);
    svg.focus();

    // Default factor 1.2 about the centre 20: half-span 10 becomes 10 / 1.2.
    svg.dispatch("keydown", { key: "=" });
    const zoomed = c.zoom.domain()!;
    expect(zoomed[0]).toBeCloseTo(20 - 10 / 1.2, 9);
    expect(zoomed[1]).toBeCloseTo(20 + 10 / 1.2, 9);
    expect(live.textContent).toBe("Zoomed in");

    svg.dispatch("keydown", { key: "-" });
    expect(live.textContent).toBe("Zoomed out");

    svg.dispatch("keydown", { key: "ArrowLeft", shiftKey: true });
    expect(live.textContent).toBe("Panned left");
    svg.dispatch("keydown", { key: "ArrowRight", shiftKey: true });
    expect(live.textContent).toBe("Panned right");

    svg.dispatch("keydown", { key: "0" });
    expect(live.textContent).toBe("Zoom reset");
    c.destroy();
  });

  it("wheel zoom stays silent so the polite region is not flooded", async () => {
    const doc = new FakeDoc();
    const host = doc.createElement("div");
    const c = line(
      host as unknown as HTMLElement,
      { data, xDomain: [10, 30] },
      { size: { width: 640, height: 320 }, features: [zoom()] },
    );
    await c.ready;
    const svg = host.queryAll((n) => n.localName === "svg")[0]!;
    const live = liveOf(host);
    const before = live.textContent;
    svg.dispatch("wheel", { deltaY: -1, clientX: 320, clientY: 100 });
    expect(c.zoom.domain()![1] - c.zoom.domain()![0]).toBeLessThan(20);
    expect(live.textContent).toBe(before);
    c.destroy();
  });

  it("advertises the zoom keys on the plot while zoom is installed (ARIA 'Plus' names the + key)", async () => {
    const doc = new FakeDoc();
    const host = doc.createElement("div");
    const c = line(
      host as unknown as HTMLElement,
      { data },
      { size: { width: 640, height: 320 }, features: [zoom()] },
    );
    await c.ready;
    const svg = host.queryAll((n) => n.localName === "svg")[0]!;
    expect(svg.getAttribute("aria-keyshortcuts")).toBe("Plus - 0 Shift+ArrowLeft Shift+ArrowRight");
    c.destroy();
    expect(svg.getAttribute("aria-keyshortcuts")).toBeNull();
  });

  it("Escape that clears a brush selection says so; Escape with nothing selected stays silent", async () => {
    const doc = new FakeDoc();
    const host = doc.createElement("div");
    const c = line(
      host as unknown as HTMLElement,
      { data, xDomain: [0, 40] },
      { size: { width: 640, height: 320 }, features: [brush()] },
    );
    await c.ready;
    const svg = host.queryAll((n) => n.localName === "svg")[0]!;
    const live = liveOf(host);
    svg.dispatch("pointerdown", { pointerId: 1, clientX: 150, clientY: 100 });
    svg.dispatch("pointermove", { pointerId: 1, clientX: 400, clientY: 100 });
    svg.dispatch("pointerup", { pointerId: 1, clientX: 400, clientY: 100 });
    expect(c.brush.range()).not.toBeNull();
    svg.focus();
    svg.dispatch("keydown", { key: "Escape" });
    expect(c.brush.range()).toBeNull();
    expect(live.textContent).toBe("Selection cleared");
    live.textContent = "";
    svg.dispatch("keydown", { key: "Escape" });
    expect(live.textContent).toBe("");
    c.destroy();
  });
});
