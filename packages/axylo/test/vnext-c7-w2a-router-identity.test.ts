import { build } from "esbuild";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { line, type LineOptions, type LineSeries } from "../src/index.js";
import { line as leanLine } from "../src/charts/line.js";
import { legend, type LegendCapability } from "../src/features/chrome.js";
import { tooltip } from "../src/features/tooltip.js";
import { pointerFrame } from "../src/features/pointer-frame.js";
import { internalsOf } from "../src/shell/runtime.js";
import { servicesFor } from "../src/shell/services.js";
import { AXYLO_FEEL_READOUT_CSS } from "../src/theme/feel-css.js";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom.js";

type Handler = (event: Event) => void;

class Root extends FakeDocument {
  readonly listeners = new Map<string, Set<Handler>>();
  constructor(
    readonly nodeType = 9,
    readonly host?: Node,
    readonly ownerDocument?: Root,
  ) {
    super();
  }
  addEventListener(type: string, handler: Handler) {
    const set = this.listeners.get(type) ?? new Set();
    set.add(handler);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, handler: Handler) {
    const set = this.listeners.get(type);
    set?.delete(handler);
    if (!set?.size) this.listeners.delete(type);
  }
  receive(event: Event) {
    for (const handler of [...(this.listeners.get(event.type) ?? [])]) handler(event);
  }
}

class Node extends FakeElement {
  readonly nodeType = 1;
  tabIndex = -1;
  get localName() {
    return this.tagName;
  }
  get parentElement() {
    return this.parentNode as Node | null;
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  get className() {
    return this.getAttribute("class") ?? "";
  }
  set className(value: string) {
    this.setAttribute("class", value);
  }
  override get id() {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  override get clientWidth() {
    return 640;
  }
  override get clientHeight() {
    return 300;
  }
  override get offsetWidth() {
    return 100;
  }
  override get offsetHeight() {
    return 40;
  }
  byClass(name: string) {
    return this.find((node) =>
      (node.getAttribute("class") ?? "").split(/\s+/).includes(name),
    ) as Node | null;
  }
  querySelectorAll(selector: string) {
    const [, name, value] = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(selector) ?? [];
    return this.all(
      (node) =>
        name !== undefined &&
        (value === undefined ? node.hasAttribute(name) : node.getAttribute(name) === value),
    );
  }
  closest(tag: string) {
    for (let el: Node | null = this; el; el = el.parentElement) if (el.tagName === tag) return el;
    return null;
  }
  override getRootNode(): Root {
    return this.parentElement?.getRootNode() ?? (this.ownerDocument as Root);
  }
  override focus() {
    const root = this.getRootNode();
    const previous = root.activeElement as Node | null;
    if (previous === this) return;
    previous?.fire("focusout", { relatedTarget: this });
    root.activeElement = this;
    if (root.host) root.host.ownerDocument.activeElement = root.host;
    this.fire("focusin", { relatedTarget: previous });
  }
  fire(type: string, detail: Record<string, unknown> = {}) {
    const path: Node[] = [];
    for (let el: Node | null = this; el; el = el.parentElement) path.push(el);
    const root = this.getRootNode();
    const event = {
      type,
      target: this,
      composed: true,
      composedPath: () => [...path, root],
      preventDefault() {},
      ...detail,
    } as unknown as Event;
    // Native bubbling: every ancestor's own listeners, then the root.
    for (const el of path) el.dispatch(type, event as unknown as Record<string, unknown>);
    if (type === "pointerout") {
      // pointerleave reaches each ancestor the pointer actually left.
      const related = (detail.relatedTarget ?? null) as Node | null;
      for (const el of path)
        if (!related || (el !== related && !el.contains(related)))
          el.dispatch("pointerleave", { ...event, type: "pointerleave" });
    }
    root.receive(event);
    if (root.host && event.composed) {
      Object.assign(event, { target: root.host });
      root.ownerDocument?.receive(event);
    }
  }
}

class Doc extends Root {
  readonly observed = new Set<FakeElement>();
  readonly frames = new Map<number, () => void>();
  readonly timeline = { currentTime: 0 };
  constructor() {
    super();
    const doc = this;
    let id = 0;
    Object.defineProperty(this, "defaultView", {
      value: {
        document: doc,
        getComputedStyle: () => ({ getPropertyValue: () => "" }),
        requestAnimationFrame: (cb: () => void) => (doc.frames.set(++id, cb), id),
        cancelAnimationFrame: (id: number) => doc.frames.delete(id),
        ResizeObserver: class {
          readonly targets = new Set<FakeElement>();
          observe(target: FakeElement) {
            this.targets.add(target);
            doc.observed.add(target);
          }
          unobserve(target: FakeElement) {
            this.targets.delete(target);
            doc.observed.delete(target);
          }
          disconnect() {
            for (const target of this.targets) doc.observed.delete(target);
            this.targets.clear();
          }
        },
      },
    });
  }
  override createElement(name: string) {
    return new Node(this, name);
  }
  override createElementNS(ns: string, name: string) {
    return new Node(this, name, ns);
  }
  target(parent: FakeElement = this.body) {
    const el = this.createElement("section");
    parent.append(el);
    return el;
  }
  shadow(host: Node) {
    const root = new Root(11, host, this);
    Object.defineProperty(root, "defaultView", { value: this.defaultView });
    return { root, parent: new Node(root, "shadow") };
  }
  flush() {
    this.timeline.currentTime += 16;
    const batch = [...this.frames.values()];
    this.frames.clear();
    for (const run of batch) run();
  }
}

const size = { width: 640, height: 300 };
const target = (node: Node) => node as unknown as HTMLElement;
const x = Float64Array.from({ length: 120 }, (_, i) => i);
const three = ["A", "B", "C"].map((name, j) => ({
  name,
  values: new Float64Array(120).fill(2 + 3 * j),
}));
const options = (series: readonly LineSeries[] = three): LineOptions => ({
  data: { x, series },
  yDomain: [0, 10],
});
const move = (svg: Node, clientX = 338, clientY = 140) =>
  svg.fire("pointermove", { clientX, clientY, pointerType: "mouse" });
const buttons = (host: Node) =>
  host.all((n) => n.getAttribute("class") === "axylo-legend-item") as Node[];

const listening = (root: FakeElement) =>
  [root, ...root.all(() => true)].filter((node) => node.listenerCount() > 0);

describe("lazy-arming feature controllers", () => {
  it("keeps every chart and feature bundle free of a global input router", async () => {
    for (const entry of [
      "charts/line",
      "charts/donut",
      "features/tooltip",
      "features/chrome",
      "features/crosshair",
      "index",
    ]) {
      const { metafile } = await build({
        stdin: {
          contents: `export * from './packages/axylo/src/${entry}.ts'`,
          resolveDir: process.cwd(),
        },
        bundle: true,
        format: "esm",
        minify: true,
        write: false,
        ignoreAnnotations: true,
        define: { __DEV__: "false", __BENCH__: "false" },
        metafile: true,
      });
      expect(Object.keys(metafile.inputs).some((path) => path.endsWith("/shell/intent.ts"))).toBe(
        false,
      );
    }
  });

  it("keeps lean keyboard input on the chart's own svg", async () => {
    const doc = new Doc();
    const host = doc.target();
    const lean = leanLine(target(host), options(three.slice(0, 1)), { size });
    try {
      await lean.ready;
      const svg = host.byClass("axylo-svg")!;
      expect(svg.listenerCount()).toBe(2);
      svg.fire("keydown", { key: "Home" });
      expect(lean.readout()?.point).toMatchObject({ x: 0 });
      move(svg);
      expect(host.byClass("axylo-tooltip")).toBeNull();
      expect(doc.listeners.size).toBe(0);
    } finally {
      lean.destroy();
    }
    expect(listening(host)).toEqual([]);
  });

  it("arms a readout lazily and keeps shell keyboard input beside it", async () => {
    const doc = new Doc();
    const host = doc.target();
    const chart = leanLine(target(host), options(three.slice(0, 1)), {
      size,
      features: [tooltip()],
    });
    try {
      await chart.ready;
      const svg = host.byClass("axylo-svg")!;
      expect(host.byClass("axylo-tooltip")).toBeNull();
      expect(doc.observed.size).toBe(0);
      svg.fire("pointerdown", { pointerType: "mouse" });
      expect(doc.activeElement).toBe(svg);
      svg.fire("keydown", { key: "Home" });
      expect(chart.readout()?.point).toMatchObject({ x: 0 });
      expect(host.byClass("axylo-tooltip")!.hidden).toBe(false);
    } finally {
      chart.destroy();
    }
    expect(doc.listeners.size).toBe(0);
    expect(listening(host)).toEqual([]);
  });

  it("creates no readout DOM, observer or document listener before the first intent", async () => {
    const doc = new Doc();
    const hosts = Array.from({ length: 24 }, () => doc.target());
    const charts = hosts.map((host) => line(target(host), options(), { size }));
    try {
      await Promise.all(charts.map((chart) => chart.ready));
      expect(doc.listeners.size).toBe(0);
      expect(doc.observed.size).toBe(0);
      expect(servicesFor(doc as unknown as Document).counts().size).toBe(0);
      for (const host of hosts) {
        expect(buttons(host)).toHaveLength(3);
        expect(host.byClass("axylo-tooltip")).toBeNull();
        expect(host.byClass("axylo-scrub")).toBeNull();
        expect(host.byClass("axylo-transient-svg")).toBeNull();
      }
      const capability = (charts[0]! as unknown as { legend: LegendCapability }).legend;
      capability.toggle(1);
      expect(capability.visible()).toEqual([true, false, true]);
      move(hosts[1]!.byClass("axylo-svg")!);
      expect(hosts[1]!.byClass("axylo-tooltip")!.hidden).toBe(false);
      expect(hosts.filter((host) => host.byClass("axylo-tooltip"))).toHaveLength(1);
      expect(doc.listeners.get("keydown")?.size).toBe(1);
    } finally {
      for (const chart of charts) chart.destroy();
    }
    expect(doc.listeners.size).toBe(0);
    expect(doc.frames.size).toBe(0);
    expect(doc.observed.size).toBe(0);
    for (const host of hosts) expect(listening(host)).toEqual([]);
  });

  it("leaves zero detached listening nodes after 100 mount/destroy cycles", async () => {
    const doc = new Doc();
    const host = doc.target();
    const detached: FakeElement[] = [];
    for (let cycle = 0; cycle < 100; cycle++) {
      const chart = line(target(host), options(), { size, features: [tooltip(), legend()] });
      await chart.ready;
      const figure = host.children[0]!;
      if (cycle % 2) move(host.byClass("axylo-svg")!);
      if (cycle % 3 === 0) buttons(host)[0]!.fire("pointerover");
      chart.destroy();
      detached.push(...listening(figure));
    }
    expect(detached).toHaveLength(0);
    expect(host.children).toHaveLength(0);
    expect(listening(host)).toEqual([]);
    expect(doc.listeners.size).toBe(0);
    expect(doc.frames.size).toBe(0);
    expect(doc.observed.size).toBe(0);
  });

  it("ignores internal pointerout and handles Escape from outside", async () => {
    const doc = new Doc(),
      host = doc.target();
    const chart = line(target(host), options(three.slice(0, 1)), { size });
    try {
      await chart.ready;
      const svg = host.byClass("axylo-svg")!;
      move(svg);
      const tip = host.byClass("axylo-tooltip")!;
      svg.fire("pointerout", { relatedTarget: svg.children[4] });
      expect(tip.hidden).toBe(false);
      svg.fire("pointerout", { relatedTarget: tip });
      expect(tip.hidden).toBe(false);
      tip.fire("pointerout", { relatedTarget: doc.body });
      expect(tip.hidden).toBe(true);
      move(svg);
      doc.target().fire("keydown", { key: "Escape" });
      expect(tip.hidden).toBe(true);
      move(svg);
      expect(tip.hidden).toBe(true);
      move(svg, 48);
      doc.flush();
      expect(tip.hidden).toBe(false);
    } finally {
      chart.destroy();
    }
    expect(doc.listeners.size).toBe(0);
  });

  it("works inside a shadow root with no root-level listeners at rest", async () => {
    const doc = new Doc(),
      host = doc.target();
    const { root, parent } = doc.shadow(host);
    const child = doc.target(parent);
    const chart = line(target(child), options(), { size });
    try {
      await chart.ready;
      expect(root.listeners.size).toBe(0);
      move(child.byClass("axylo-svg")!);
      const tip = child.byClass("axylo-tooltip")!;
      expect(tip.hidden).toBe(false);
      doc.target().fire("keydown", { key: "Escape" });
      expect(tip.hidden).toBe(true);
      const b = buttons(child);
      b[0]!.focus();
      b[0]!.fire("keydown", { key: "ArrowRight" });
      expect(root.activeElement).toBe(b[1]);
      expect(b.map((button) => button.tabIndex)).toEqual([-1, 0, -1]);
    } finally {
      chart.destroy();
    }
    expect(root.listeners.size).toBe(0);
    expect(doc.listeners.size).toBe(0);
    expect(listening(child)).toEqual([]);
  });
});

describe("readout and legend identity", () => {
  it("keeps a pin on its exact x and series across window and order changes; dismisses a missing interior x", async () => {
    const doc = new Doc(),
      host = doc.target();
    const window = (x: number[], series: readonly LineSeries[]): LineOptions => ({
      data: { x, series },
      yDomain: [0, 10],
    });
    const trace = (name: string, values: number[]) => ({ name, values });
    const chart = line(
      target(host),
      window([0, 10, 20], [trace("A", [2, 4, 6]), trace("B", [8, 8, 8])]),
      {
        size,
        features: [tooltip({ mode: "nearest", radius: 1000 })],
      },
    );
    try {
      await chart.ready;
      const svg = host.byClass("axylo-svg")!;
      move(svg, 338, 168);
      const tip = host.byClass("axylo-tooltip")!;
      expect(tip.textContent).toBe("A, 10: 4");
      svg.fire("click");
      chart.update(window([10, 20, 30], [trace("B", [7, 7, 7]), trace("A", [5, 6, 9])]));
      doc.flush();
      expect(tip.textContent).toBe("A, 10: 5");
      expect(tip.hidden).toBe(false);
      chart.update(window([5, 15, 25], [trace("A", [1, 2, 3]), trace("B", [6, 7, 8])]));
      doc.flush();
      expect(tip.hidden).toBe(true);
      expect(host.byClass("axylo-stage")!.className).not.toContain("axylo-pinned");
    } finally {
      chart.destroy();
    }
  });

  it("preserves focus and visibility by descriptor or values across duplicate names", async () => {
    await fc.assert(
      fc.asyncProperty(fc.shuffledSubarray([0, 1, 2], { minLength: 3 }), async (order) => {
        const doc = new Doc(),
          host = doc.target();
        const series = three.map((s) => ({ ...s, name: "Duplicate" }));
        const chart = line(target(host), options(series), { size, features: [legend()] });
        try {
          await chart.ready;
          buttons(host)[1]!.focus();
          chart.legend.toggle(1);
          chart.update(options(order.map((i) => (i === 1 ? { ...series[i]! } : series[i]!))));
          doc.flush();
          expect(chart.legend.visible()).toEqual(order.map((i) => i !== 1));
          expect(doc.activeElement).toBe(buttons(host)[order.indexOf(1)]);
          expect(buttons(host).map((button) => button.tabIndex)).toEqual(
            order.map((i) => (i === 1 ? 0 : -1)),
          );
        } finally {
          chart.destroy();
        }
      }),
      { numRuns: 15 },
    );
  });

  it("marks the emphasized series beyond the palette and restores all marks on leave", async () => {
    const doc = new Doc(),
      host = doc.target();
    const series = Array.from({ length: 11 }, (_, i) => ({
      name: `S${i}`,
      values: new Float64Array(120).fill(i),
    }));
    const chart = line(target(host), options(series), { size });
    try {
      await chart.ready;
      const b = buttons(host)[10]!,
        other = buttons(host)[1]!;
      b.fire("pointerover");
      const stage = host.byClass("axylo-stage")!;
      const active = host.all((n) => n.getAttribute("data-axylo-emphasized") !== null);
      expect(stage.getAttribute("data-axylo-emphasis")).toBe("10");
      expect(active.map((n) => n.getAttribute("data-series"))).toEqual(["10"]);
      expect(AXYLO_FEEL_READOUT_CSS).toContain("[data-series]:not([data-axylo-emphasized])");
      b.fire("pointerout", { relatedTarget: other });
      other.fire("pointerover");
      expect(stage.getAttribute("data-axylo-emphasis")).toBe("1");
      other.fire("pointerout", { relatedTarget: stage });
      expect(stage.getAttribute("data-axylo-emphasis")).toBeNull();
      expect(internalsOf(chart)).not.toBeNull();
    } finally {
      chart.destroy();
    }
  });
});

it("applies an isolated pointer move immediately without queuing a frame", () => {
  const doc = new Doc(),
    samples: number[] = [];
  const pointer = pointerFrame(
    (x) => samples.push(x),
    () => doc.defaultView,
  );
  const event = (clientX: number) => ({ clientX, clientY: 0 }) as PointerEvent;
  pointer.move(event(10));
  expect(samples).toEqual([10]);
  expect(doc.frames.size).toBe(0);
  pointer.move(event(20));
  pointer.move(event(30));
  expect(doc.frames.size).toBe(1);
  doc.flush();
  expect(samples).toEqual([10, 30]);
  expect(doc.frames.size).toBe(0);
  doc.flush();
  pointer.move(event(40));
  expect(samples).toEqual([10, 30, 40]);
  expect(doc.frames.size).toBe(0);
});
