// Accessibility gaps closed in lab w11: browser key chords pass through chart navigation, and a pinned tooltip
// stays distinguishable when forced colours strip its box-shadow.
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { line } from "../src/charts/line.js";
import { AXYLO_FEEL_READOUT_CSS, feelCss } from "../src/theme/feel-css.js";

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

const NAVIGATION_KEYS = [
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Enter",
  " ",
  "Escape",
] as const;
const CHORD_MODIFIERS = ["altKey", "ctrlKey", "metaKey"] as const;

async function mounted() {
  const doc = new FakeDoc();
  const host = doc.createElement("div");
  const chart = line(
    host as unknown as HTMLElement,
    { data },
    { size: { width: 640, height: 320 } },
  );
  await chart.ready;
  const svg = host.queryAll((n) => n.localName === "svg")[0]!;
  const live = host.queryAll((n) => n.getAttribute("aria-live") === "polite")[0]!;
  const focus = vi.fn();
  const select = vi.fn();
  chart.on("focus", focus);
  chart.on("select", select);
  svg.focus();
  /** Sends one keydown and reports whether the chart claimed it. */
  const press = (key: string, modifiers: Record<string, boolean> = {}): boolean => {
    const preventDefault = vi.fn();
    svg.dispatch("keydown", {
      key,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      ...modifiers,
      preventDefault,
    });
    return preventDefault.mock.calls.length > 0;
  };
  return { chart, live, focus, select, press };
}

describe("w11: chart navigation leaves browser chords to the browser", () => {
  it("ignores every navigation key held with Alt, Ctrl or Meta", async () => {
    const { chart, live, focus, select, press } = await mounted();
    const before = live.textContent;
    for (const modifier of CHORD_MODIFIERS)
      for (const key of NAVIGATION_KEYS) {
        // Alt+ArrowLeft is Back, Ctrl/Cmd+Home/End scroll the page: none may be cancelled or move the focus.
        expect(press(key, { [modifier]: true }), `${modifier}+${key}`).toBe(false);
      }
    expect(focus).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
    expect(chart.readout()).toBeNull();
    expect(live.textContent).toBe(before);
    chart.destroy();
  });

  it("ignores a chord whatever else is held, for any modifier combination with Alt, Ctrl or Meta", async () => {
    const { chart, focus, select, press } = await mounted();
    fc.assert(
      fc.property(
        fc.constantFrom(...NAVIGATION_KEYS),
        fc.record({
          altKey: fc.boolean(),
          ctrlKey: fc.boolean(),
          metaKey: fc.boolean(),
          shiftKey: fc.boolean(),
        }),
        (key, modifiers) => {
          fc.pre(modifiers.altKey || modifiers.ctrlKey || modifiers.metaKey);
          expect(press(key, modifiers)).toBe(false);
          expect(focus).not.toHaveBeenCalled();
          expect(select).not.toHaveBeenCalled();
          expect(chart.readout()).toBeNull();
        },
      ),
    );
    chart.destroy();
  });

  it("still navigates on the bare keys", async () => {
    const { chart, live, focus, press } = await mounted();
    expect(press("ArrowRight")).toBe(true);
    expect(focus).toHaveBeenCalledTimes(1);
    const first = chart.readout();
    expect(first).not.toBeNull();
    expect(live.textContent).toBe((first as { text: string }).text);
    expect(press("End")).toBe(true);
    expect(focus).toHaveBeenCalledTimes(2);
    expect(chart.readout()).not.toEqual(first);
    // A chord after a focus exists leaves that focus where it is.
    const held = chart.readout();
    expect(press("ArrowLeft", { altKey: true })).toBe(false);
    expect(press("Home", { ctrlKey: true })).toBe(false);
    expect(press("Home", { metaKey: true })).toBe(false);
    expect(chart.readout()).toEqual(held);
    expect(focus).toHaveBeenCalledTimes(2);
    expect(press("Home")).toBe(true);
    expect(chart.readout()).not.toEqual(held);
    chart.destroy();
  });

  it("keeps Shift+ArrowLeft/Right free for the zoom feature's pan and claims the other Shift keys", async () => {
    const { chart, press } = await mounted();
    expect(press("ArrowLeft", { shiftKey: true })).toBe(false);
    expect(press("ArrowRight", { shiftKey: true })).toBe(false);
    expect(press("ArrowDown", { shiftKey: true })).toBe(true);
    chart.destroy();
  });
});

/** The bodies of every `@media (forced-colors: active)` block in a stylesheet, matched by braces. */
function forcedColorsBlocks(css: string): string[] {
  const blocks: string[] = [];
  const opener = /@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{/g;
  for (let m = opener.exec(css); m; m = opener.exec(css)) {
    let depth = 1;
    let i = opener.lastIndex;
    for (; i < css.length && depth; i++) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0;
    blocks.push(css.slice(opener.lastIndex, i - 1));
  }
  return blocks;
}
const PINNED_RULE = /\.axylo-pinned\s*>\s*\.axylo-tooltip\s*\{([^}]*)\}/g;
const SYSTEM_COLOR =
  /\b(?:Highlight|CanvasText|ButtonText|LinkText|ButtonBorder|SelectedItem|Mark)\b/;

describe("w11: a pinned tooltip is distinguishable in forced colours", () => {
  for (const [name, css] of [
    ["the tooltip feature's adopted sheet", AXYLO_FEEL_READOUT_CSS],
    ["the combined feel stylesheet", feelCss()],
  ] as const) {
    it(`${name} rings the pinned tooltip inside a forced-colors block`, () => {
      const rules = forcedColorsBlocks(css).flatMap((block) =>
        [...block.matchAll(PINNED_RULE)].map((m) => m[1]!),
      );
      expect(rules).toHaveLength(1);
      const outline = /(?:^|;)\s*outline\s*:\s*([^;]+)/.exec(rules[0]!)?.[1] ?? "";
      // Forced colours keep outlines and system colours but drop box-shadow, so the cue has to be one of these.
      expect(Number(/(\d+(?:\.\d+)?)px/.exec(outline)?.[1])).toBeGreaterThanOrEqual(2);
      expect(outline).toMatch(/\bsolid\b/);
      expect(outline).toMatch(SYSTEM_COLOR);
      expect(rules[0]).not.toMatch(/box-shadow/);
      // Drawn inside the border box, the ring cannot be clipped at a stage edge or by the strip's overflow.
      expect(Number(/outline-offset\s*:\s*(-?\d+(?:\.\d+)?)px/.exec(rules[0]!)?.[1])).toBeLessThan(
        0,
      );
    });

    it(`${name} keeps the pinned look outside forced colours a box-shadow only`, () => {
      const outside = forcedColorsBlocks(css).reduce((rest, block) => rest.replace(block, ""), css);
      const rules = [...outside.matchAll(PINNED_RULE)].map((m) => m[1]!);
      expect(rules).toHaveLength(1);
      expect(rules[0]).toMatch(/^\s*box-shadow\s*:/);
      expect(rules[0]).not.toMatch(/outline/);
    });
  }
});
