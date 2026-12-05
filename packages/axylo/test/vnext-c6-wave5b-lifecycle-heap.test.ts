import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { compact } from "../src/charts/compact";
import { acceptedData, line, lineDriver, type LineOptions, type LineState } from "../src/charts/line";
import { line as defaultLine } from "../src/defaults/wrap";
import { brush } from "../src/features/brush";
import { crosshair } from "../src/features/crosshair";
import { legend, title } from "../src/features/chrome";
import { interactive } from "../src/features/interactive";
import { readouts } from "../src/features/pointer-frame";
import { stream } from "../src/features/stream";
import { zoom } from "../src/features/zoom";
import { hasHiddenSeries } from "../src/inspection/visibility";
import type { ThemeRoot } from "../src/shell/contracts";
import { internalsOf, mountChart } from "../src/shell/runtime";
import { servicesFor } from "../src/shell/services";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

class Listeners {
  readonly entries = new Map<string, Set<unknown>>();
  get size() {
    return this.entries.size;
  }
  add = (name: string, callback: unknown, options?: boolean | AddEventListenerOptions): void => {
    const key = this.key(name, options);
    let list = this.entries.get(key);
    if (!list) this.entries.set(key, (list = new Set()));
    list.add(callback);
  };
  remove = (name: string, callback: unknown, options?: boolean | EventListenerOptions): void => {
    const key = this.key(name, options);
    const list = this.entries.get(key);
    if (list?.delete(callback) && !list.size) this.entries.delete(key);
  };
  private key(name: string, options?: boolean | EventListenerOptions) {
    return (
      (options === true || (typeof options === "object" && options.capture) ? "capture:" : "") +
      name
    );
  }
}

class TestNode extends FakeElement {
  get element(): HTMLElement {
    return this as unknown as HTMLElement;
  }
  get localName() {
    return this.tagName;
  }
  get parentElement() {
    return this.parentNode;
  }
  get viewBox() {
    return this.localName === "svg" ? this.getAttribute("viewBox") : undefined;
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  override get id() {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get className() {
    return this.getAttribute("class") ?? "";
  }
  set className(value: string) {
    this.setAttribute("class", value);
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
  matches(selector: string): boolean {
    return selector.startsWith(".")
      ? this.className.split(" ").includes(selector.slice(1))
      : selector === this.localName;
  }
  closest(selector: string): TestNode | null {
    for (let node: TestNode | null = this; node; node = node.parentElement as TestNode | null)
      if (node.matches(selector)) return node;
    return null;
  }
  querySelector(selector: string): TestNode | null {
    return this.find((node) => (node as TestNode).matches(selector)) as TestNode | null;
  }
  after(node: TestNode): void {
    const parent = this.parentNode!;
    parent.insertBefore(node, parent.children[parent.children.indexOf(this) + 1] ?? null);
  }
  override remove(): void {
    if (this.parentNode && this.contains(this.ownerDocument.activeElement))
      this.ownerDocument.activeElement = null;
    super.remove();
  }
}

class TestDocument extends FakeDocument {
  readonly frames = new Map<number, () => void>();
  readonly resizeObservers = new Set<Set<TestNode>>();
  readonly mutations = new Map<
    (records: readonly { removedNodes: readonly TestNode[] }[]) => void,
    Set<object>
  >();
  readonly windowEvents = new Listeners();
  readonly mediaEvents = new Listeners();
  readonly events = new Listeners();
  readonly addEventListener = this.events.add;
  readonly removeEventListener = this.events.remove;

  constructor() {
    super();
    const doc = this;
    let nextFrame = 0;
    Object.defineProperty(this, "defaultView", {
      value: {
        addEventListener: this.windowEvents.add,
        removeEventListener: this.windowEvents.remove,
        matchMedia: () => ({
          matches: false,
          addEventListener: this.mediaEvents.add,
          removeEventListener: this.mediaEvents.remove,
        }),
        requestAnimationFrame: (cb: () => void) => {
          const id = nextFrame++;
          this.frames.set(id, cb);
          return id;
        },
        cancelAnimationFrame: (id: number) => this.frames.delete(id),
        getComputedStyle: () => ({ getPropertyValue: () => "1", position: "absolute" }),
        ResizeObserver: class {
          readonly targets = new Set<TestNode>();
          observe(target: TestNode): void {
            this.targets.add(target);
            doc.resizeObservers.add(this.targets);
          }
          unobserve(target: TestNode): void {
            this.targets.delete(target);
          }
          disconnect(): void {
            this.targets.clear();
            doc.resizeObservers.delete(this.targets);
          }
        },
        MutationObserver: class {
          readonly targets = new Set<object>();
          constructor(
            readonly notify: (records: readonly { removedNodes: readonly TestNode[] }[]) => void,
          ) {}
          observe(target: object): void {
            this.targets.add(target);
            doc.mutations.set(this.notify, this.targets);
          }
          disconnect(): void {
            this.targets.clear();
            doc.mutations.delete(this.notify);
          }
        },
      },
    });
  }

  override createElement(name: string) {
    return new TestNode(this, name);
  }
  override createElementNS(ns: string, name: string) {
    return new TestNode(this, name, ns);
  }
  createHost(): TestNode {
    const host = this.createElement("section");
    this.body.append(host);
    return host;
  }
  notifyDetach(...removedNodes: TestNode[]): void {
    for (const [notify, targets] of this.mutations)
      if (targets.has(this)) notify([{ removedNodes }]);
  }
  flushFrames(): void {
    const frames = [...this.frames.values()];
    this.frames.clear();
    for (const render of frames) render();
  }
  get services() {
    return servicesFor(this as unknown as Document);
  }
}

const options = () => ({
  data: {
    x: Float64Array.from({ length: 120 }, (_, i) => i),
    series: [0, 1, 2].map((s) => ({
      name: ["A", "B", "C"][s]!,
      values: Float64Array.from({ length: 120 }, (_, i) => 10 * s + (i % 10)),
    })),
  },
  yDomain: [0, 30] as const,
});
const polished = () => [...interactive({ crosshair: { axis: "both" } }), legend()] as const;
const hover = (svg: TestNode, x = 338) =>
  svg.dispatch("pointermove", { type: "pointermove", clientX: x, clientY: 140 });
const svgNode = (host: TestNode) => host.querySelector(".axylo-svg")!;
const allCountsZero = { size: 0, theme: 0, detach: 0, pending: 0 };

function expectIdle(doc: TestDocument): void {
  expect(doc.services.counts()).toEqual(allCountsZero);
  expect(doc.resizeObservers.size).toBe(0);
  expect(doc.mutations.size).toBe(0);
  expect(doc.frames.size).toBe(0);
  expect(doc.windowEvents.size).toBe(0);
  expect(doc.mediaEvents.size).toBe(0);
  expect(doc.events.size).toBe(0);
}

type Probes = [string, WeakRef<object>][];
function probe(probes: Probes, name: string, object: object): void {
  probes.push([name, new WeakRef(object)]);
}

async function expectCollected(probes: Probes): Promise<void> {
  const gc = globalThis.gc;
  expect(gc, "Vitest forks must expose GC for retention checks").toBeTypeOf("function");
  let remaining: string[] = [];
  for (let i = 0; i < 8; i++) {
    // WeakRef targets stay alive for the job that created or dereferenced them.
    await new Promise<void>((resolve) => setImmediate(resolve));
    gc!();
    remaining = probes.flatMap(([label, ref]) => (ref.deref() === undefined ? [] : [label]));
    if (!remaining.length) break;
  }
  expect(remaining).toEqual([]);
}

describe("Wave 5B chart lifetime", () => {
  it("leaves retained stream, zoom and brush capabilities inert after destroy", async () => {
    const doc = new TestDocument();
    const host = doc.createHost();
    const onChange = vi.fn();
    const onRange = vi.fn();
    const chart = line(host.element, options(), {
      features: [stream({ keep: 8 }), zoom(), brush({ onChange })],
    });
    await chart.ready;
    const { stream: feed, zoom: view, brush: selection } = chart;
    feed.appendBatch(
      [0, 1, 2],
      [
        [1, 2, 3],
        [11, 12, 13],
        [21, 22, 23],
      ],
    );
    expect(feed.length()).toBe(3);
    view.setDomain([0, 2]);
    selection.onRange(onRange);
    selection.setRange({ x: [0, 1] });
    expect(onChange).toHaveBeenCalledOnce();
    expect(onRange).toHaveBeenCalledOnce();
    expect(selection.range()).toEqual({ x: [0, 1] });

    chart.destroy();
    const domain = view.domain();
    const diagnostics = chart.diagnostics();
    const lateRange = vi.fn();
    const off = selection.onRange(lateRange);
    feed.append(3, 4, 14, 24);
    feed.appendBatch([4], [[5], [15], [25]]);
    feed.append(NaN);
    view.setDomain([1, 2]);
    view.reset();
    selection.setRange({ x: [1, 2] });
    selection.clear();
    off();
    expect(feed.length()).toBe(0);
    expect(view.domain()).toEqual(domain);
    expect(selection.range()).toBeNull();
    expect(onChange).toHaveBeenCalledOnce();
    expect(onRange).toHaveBeenCalledOnce();
    expect(lateRange).not.toHaveBeenCalled();
    expect(chart.diagnostics()).toEqual(diagnostics);
    expect(host.children).toHaveLength(0);
    expectIdle(doc);
  });

  it("releases both stream delta banks and the SVG with a retained capability", async () => {
    const doc = new TestDocument();
    const host = doc.createHost();
    const probes: Probes = [];
    async function exercise() {
      const chart = line(host.element, options(), { features: [stream({ keep: 8 })] });
      await chart.ready;
      const inner = internalsOf(chart)!;
      chart.stream.appendBatch(
        [0, 1, 2],
        [
          [1, 2, 3],
          [11, 12, 13],
          [21, 22, 23],
        ],
      );
      const first = (inner.state() as LineState).x;
      chart.stream.append(3, 4, 14, 24);
      const second = (inner.state() as LineState).x;
      expect(second).not.toBe(first);
      expect(second[3]).toBe(3);
      probe(probes, "first stream bank", first);
      probe(probes, "second stream bank", second);
      probe(probes, "stream SVG", inner.svg);
      chart.destroy();
      return chart.stream;
    }

    const feed = await exercise();
    await expectCollected(probes);
    expect(feed.length()).toBe(0);
    expectIdle(doc);
  });

  it("releases the detached line SVG while the chart and its pointer capabilities are held", async () => {
    const doc = new TestDocument();
    const probes: Probes = [];
    async function exercise() {
      const host = doc.createHost();
      const chart = line(host.element, options(), { features: [zoom(), brush()] });
      await chart.ready;
      chart.zoom.setDomain([3, 52]);
      chart.brush.setRange({ x: [8, 24] });
      const svg = svgNode(host);
      probe(probes, "stage SVG", svg);
      expect(svg.listenerCount()).toBeGreaterThan(2);
      chart.destroy();
      expect(svg.listenerCount()).toBe(0);
      expect(host.children).toHaveLength(0);
      expectIdle(doc);
      return chart;
    }

    const chart = await exercise();
    await expectCollected(probes);
    expect(chart.zoom.domain()).toEqual([3, 52]);
    expect(chart.brush.range()).toBeNull();
  });

  it("releases a document and its other mounts when only a destroyed handle is held", async () => {
    const probes: Probes = [];
    async function exercise() {
      const doc = new TestDocument();
      const host = doc.createHost();
      const chart = line(host.element, options());
      const sibling = line(host.element, options());
      await Promise.all([chart.ready, sibling.ready]);
      probe(probes, "document", doc);
      probe(probes, "sibling SVG", internalsOf(sibling)!.svg);
      chart.destroy();
      expect(internalsOf(host)).toBe(internalsOf(sibling));
      expect(host.children).toHaveLength(1);
      return chart;
    }

    const chart = await exercise();
    await expectCollected(probes);
    expect(chart.readout()).toBeNull();
  });

  it("releases borrowed compact data and detached nodes with its handle held", async () => {
    const probes: Probes = [];
    function exercise() {
      const doc = new TestDocument();
      const host = doc.createHost();
      const chart = compact(host.element, { values: Float64Array.of(1, 2, 3) });
      const next = Float64Array.of(4, 5, 6);
      chart.update({ values: next });
      const svg = host.children[0]!;
      probe(probes, "compact SVG", svg);
      probe(probes, "compact path", svg.children[0]!);
      probe(probes, "compact values", next);
      probe(probes, "compact host", host);
      probe(probes, "compact document", doc);
      expect(doc.resizeObservers.size).toBe(1);
      chart.destroy();
      expect(host.children).toHaveLength(0);
      expectIdle(doc);
      return chart;
    }

    const chart = exercise();
    await expectCollected(probes);
    chart.destroy();
    chart.resize(160, 48);
    chart.update({ values: [7, 8, 9] });
    await chart.ready;
  });

  it("releases borrowed line columns with the destroyed SVG still held", async () => {
    const doc = new TestDocument();
    const host = doc.createHost();
    const probes: Probes = [];
    async function exercise() {
      const x = Float64Array.of(0, 1, 2);
      const y = Float64Array.of(2, 4, 8);
      const chart = line(host.element, {
        data: { x, series: [{ values: y }] },
        // A caller's formatter can retain a column independently of the line state.
        xFormat: (value) => String(x[value] ?? value),
      });
      await chart.ready;
      const { svg } = internalsOf(chart)!;
      expect(svg.children[2]?.getAttribute("class")).toBe("axylo-axis axylo-x");
      expect(acceptedData(svg)?.x).toBe(x);
      expect(acceptedData(svg)?.series[0]?.values).toBe(y);
      probe(probes, "borrowed x", x);
      probe(probes, "borrowed y", y);
      chart.destroy();
      return svg;
    }

    const svg = await exercise();
    await expectCollected(probes);
    expect(acceptedData(svg)).toBeNull();
    expectIdle(doc);
  });

  it.each([
    { tier: "Raw", mount: (node: TestNode, config: LineOptions) => line(node.element, config) },
    {
      tier: "Default",
      mount: (node: TestNode, config: LineOptions) => defaultLine(node.element, config),
    },
    {
      tier: "Polished",
      mount: (node: TestNode, config: LineOptions) =>
        line(node.element, config, { features: polished() }),
    },
  ])(
    "$tier releases each of 100 charts with every destroyed handle retained",
    async ({ tier, mount }) => {
      const doc = new TestDocument();
      const host = doc.createHost();
      const keep: ReturnType<typeof line>[] = [];
      const probes: Probes = [];
      const cycle = async (n: number): Promise<void> => {
        const config = options();
        const chart = mount(host, config);
        keep.push(chart);
        await chart.ready;
        const svg = svgNode(host);
        if (tier !== "Raw") {
          hover(svg);
          expect(host.querySelector(".axylo-transient-svg")).not.toBeNull();
        }
        chart.resize(620, 280);
        if (n % 10 === 0) {
          probe(probes, `columns ${n}`, config.data.x);
          probe(probes, `stage SVG ${n}`, svg);
        }
        chart.destroy();
        expectIdle(doc);
        expect(host.children).toHaveLength(0);
        expect(svg.listenerCount()).toBe(0);
        expect(internalsOf(chart)).toBeNull();
        expect(internalsOf(host)).toBeNull();
      };

      for (let n = 0; n < 100; n++) await cycle(n);
      await expectCollected(probes);
      expect(keep).toHaveLength(100);
      expect(keep.every((chart) => chart.readout() === null)).toBe(true);
      expect(doc.body.children).toEqual([host]);
    },
  );

  it("cancels first-frame work and keeps destroyed handle operations safe", async () => {
    const doc = new TestDocument();
    const host = doc.createHost();
    const chart = line(host.element, options(), {
      features: [...polished(), title({ title: "Pending" })],
    });
    const next = vi.fn(options);
    const listener = vi.fn();
    internalsOf(chart)!.host.submit({}, next);
    const svg = internalsOf(chart)!.svg as unknown as TestNode;
    const rejected = expect(chart.ready).rejects.toThrow("destroyed before ready");
    chart.resize(610, 300);
    chart.destroy();
    chart.destroy();
    await rejected;
    chart.update(options());
    chart.resize(610, 300);
    chart.on("render", listener)();
    chart.focus(0);
    chart.openTable();
    chart.closeTable();
    chart.legend.toggle(0);
    chart.title.setTitle("Destroyed");
    expect(chart.legend.visible()).toEqual([]);
    expectIdle(doc);
    expect(host.children).toHaveLength(0);
    expect(svg.listenerCount()).toBe(0);
    expect(next).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
  });

  it("handles destroy from the first render listener without completing ready", async () => {
    const doc = new TestDocument();
    const host = doc.createHost();
    const chart = line(host.element, options(), { features: polished() });
    chart.on("render", chart.destroy);
    await expect(chart.ready).rejects.toThrow("destroyed before ready");
    expect(host.children).toHaveLength(0);
    expectIdle(doc);
  });

  it.each(["explicit destroy", "observer detach"])(
    "releases pinned readout and chrome after reparenting and %s",
    async (end) => {
      const doc = new TestDocument();
      const probes: Probes = [];
      async function exercise() {
        const parent = doc.createHost();
        const host = doc.createHost();
        const theme: ThemeRoot = {
          element: parent.element,
          read: () => ({ values: {}, forcedColors: false }),
          invalidate() {},
        };
        const chart = line(host.element, options(), {
          theme,
          features: [...polished(), title({ title: "Dashboard", subtitle: "Monthly" })],
        });
        const off = chart.on("hover", () => {});
        await chart.ready;
        expect(doc.services.counts()).toEqual({ size: 2, theme: 1, detach: 1, pending: 0 });
        const inner = internalsOf(chart)!;
        const svg = svgNode(host);
        const container = host.querySelector(".axylo-legend")!;
        const hidden = container.children[1]!;
        container.dispatch("click", { target: hidden });
        expect(chart.legend.visible()).toEqual([true, false, true]);
        hover(svg);
        svg.dispatch("click", {});
        const tip = host.querySelector(".axylo-tooltip")!;
        const guide = host.querySelector(".axylo-transient-svg")!;
        const scrub = host.querySelector(".axylo-scrub")!;
        const cross = guide.all((n) => (n as TestNode).matches(".axylo-crosshair"));
        expect(cross.some((node) => node.getAttribute("display") === null)).toBe(true);
        expect(tip.hidden).toBe(false);
        expect(tip.all((n) => (n as TestNode).matches(".axylo-tip-row"))).toHaveLength(2);
        expect(svg.parentElement?.getAttribute("class")).toContain("axylo-pinned");
        expect(doc.resizeObservers.size).toBe(2);
        expect(doc.windowEvents.size).toBe(2);
        expect(doc.events.size).toBe(1);

        chart.openTable();
        probe(probes, "table", host.querySelector(".axylo-table")!);
        parent.append(host);
        doc.notifyDetach(host);
        expect(internalsOf(host)).toBe(inner);
        expect(tip.isConnected).toBe(true);
        expect(tip.hidden).toBe(false);
        hover(svg, 615);
        chart.resize(600, 290);
        expect(doc.frames.size).toBe(2);
        probe(probes, "theme", theme);
        probe(probes, "host", host);
        probe(probes, "figure", host.querySelector("figure")!);
        probe(probes, "SVG", svg);
        probe(probes, "tooltip", tip);
        probe(probes, "tooltip row", tip.querySelector(".axylo-tip-row")!);
        probe(probes, "guide viewport", guide);
        probe(probes, "scrub", scrub);
        probe(probes, "crosshair", cross[0]!);
        probe(probes, "legend", container);
        probe(probes, "title", host.querySelector(".axylo-title-bar")!);
        probe(probes, "lookup", inner.host.lookup!()!);
        probe(probes, "state", inner.state() as object);

        host.remove();
        if (end === "explicit destroy") chart.destroy();
        doc.notifyDetach(host);
        expectIdle(doc);
        expect(host.children).toHaveLength(0);
        expect(parent.children).toHaveLength(0);
        expect(guide.parentNode).toBeNull();
        expect(guide.children).toHaveLength(0);
        expect(svg.listenerCount() + tip.listenerCount() + container.listenerCount()).toBe(0);
        expect(tip.parentNode).toBeNull();
        expect(readouts.get(inner.host)).toBeUndefined();
        expect(inner.guides).toBeUndefined();
        expect(inner.paintHover).toBeUndefined();
        expect(inner.filterFocus).toBeUndefined();
        expect(hasHiddenSeries(chart)).toBe(false);
        expect(internalsOf(host)).toBeNull();
        expect(internalsOf(chart)).toBeNull();
        return { chart, off };
      }

      const { chart, off } = await exercise();
      await expectCollected(probes);
      off();
      chart.destroy();
      expect(chart.legend.visible()).toEqual([]);
      expectIdle(doc);
    },
  );

  it("releases a standalone crosshair and a frame with request ID zero", async () => {
    const doc = new TestDocument();
    const host = doc.createHost();
    const chart = line(host.element, options(), { features: [crosshair({ axis: "both" })] });
    await chart.ready;
    const svg = svgNode(host);
    hover(svg);
    hover(svg, 615);
    const transient = host.querySelector(".axylo-transient-svg")!;
    expect(transient.children).toHaveLength(2);
    expect(doc.frames.has(0)).toBe(true);
    chart.destroy();
    expectIdle(doc);
    expect(svg.listenerCount()).toBe(0);
    expect(transient.parentNode).toBeNull();
    expect(transient.children).toHaveLength(0);
  });

  it("restores shared-host ownership and drops the shared theme after the last destroy", async () => {
    const doc = new TestDocument();
    const host = doc.createHost();
    const theme: ThemeRoot = {
      element: host.element,
      read: () => ({ values: {}, forcedColors: false }),
      invalidate() {},
    };
    const unsubscribed = doc.services.theme(theme);
    const [first, middle, last] = [0, 1, 2].map(() => line(host.element, options(), { theme })) as [
      ReturnType<typeof line>,
      ReturnType<typeof line>,
      ReturnType<typeof line>,
    ];
    await Promise.all([first.ready, middle.ready, last.ready]);
    const shared = doc.services.theme(theme);
    expect(shared).not.toBe(unsubscribed);
    expect(internalsOf(host)).toBe(internalsOf(last));
    expect(doc.services.counts()).toEqual({ size: 6, theme: 3, detach: 3, pending: 0 });

    middle.destroy();
    expect(internalsOf(host)).toBe(internalsOf(last));
    last.destroy();
    expect(internalsOf(host)).toBe(internalsOf(first));
    expect(doc.services.theme(theme)).toBe(shared);
    expect(doc.services.counts()).toEqual({ size: 2, theme: 1, detach: 1, pending: 0 });
    first.destroy();
    expect(internalsOf(host)).toBeNull();
    expect(doc.services.theme(theme)).not.toBe(shared);
    expect(host.children).toHaveLength(0);
    expectIdle(doc);
  });

  it("cancels a trailing summary after a fast patch", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const doc = new TestDocument();
    const summary = vi.fn(lineDriver.summary);
    const chart = mountChart(
      doc.createHost().element,
      { ...lineDriver, summary, patchFast: () => true },
      { options: options() },
    );
    try {
      await chart.ready;
      internalsOf(chart)!.host.submit({}, options);
      expect(vi.getTimerCount()).toBe(1);
      chart.destroy();
      expect(vi.getTimerCount()).toBe(0);
      await vi.runAllTimersAsync();
      expect(summary).toHaveBeenCalledTimes(1);
      expectIdle(doc);
    } finally {
      chart.destroy();
      vi.useRealTimers();
    }
  });

  it("keeps the newest surviving mount registered for any teardown order", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.nat(), { minLength: 1, maxLength: 8 }), async (order) => {
        const doc = new TestDocument();
        const host = doc.createHost();
        const config = options();
        const charts = order.map(() => line(host.element, config));
        try {
          await Promise.all(charts.map((chart) => chart.ready));
          const live = charts.slice();
          for (const index of order) {
            const [destroyed] = live.splice(index % live.length, 1);
            destroyed!.destroy();
            expect(internalsOf(destroyed!)).toBeNull();
            expect(internalsOf(host)).toBe(live.length ? internalsOf(live.at(-1)!) : null);
            expect(doc.services.counts().size).toBe(2 * live.length);
          }
          expect(host.children).toHaveLength(0);
          expectIdle(doc);
        } finally {
          for (const chart of charts) chart.destroy();
        }
      }),
      { numRuns: 30 },
    );
  });

  it("keeps all 24 Polished dashboard tooltips dormant until input", async () => {
    const doc = new TestDocument();
    const hosts = Array.from({ length: 24 }, () => doc.createHost());
    const charts = hosts.map((host) => line(host.element, options(), { features: polished() }));
    try {
      await Promise.all(charts.map((chart) => chart.ready));
      for (const chart of charts) {
        const inner = internalsOf(chart)!;
        const readout = readouts.get(inner.host);
        expect(readout?.guide).toBeTypeOf("function");
        // Bounds are installed with the tooltip session that owns the pooled rows.
        expect(readout?.bounds).toBeUndefined();
        expect(inner.guides).toBeUndefined();
      }
      const transient = (n: FakeElement) =>
        /(?:tooltip|tip-row|scrub|crosshair|transient-svg)/.test((n as TestNode).className);
      expect(doc.body.all(transient)).toHaveLength(0);
      expect(doc.windowEvents.size).toBe(0);
      expect(doc.resizeObservers.size).toBe(1);

      hover(svgNode(hosts[0]!));
      doc.flushFrames();
      expect(hosts[0]!.querySelector(".axylo-tooltip")).not.toBeNull();
      expect(hosts[0]!.querySelector(".axylo-transient-svg")).not.toBeNull();
      expect(hosts[0]!.all((n) => (n as TestNode).matches(".axylo-tip-row"))).toHaveLength(3);
      expect(hosts.slice(1).flatMap((host) => host.all(transient))).toHaveLength(0);
    } finally {
      for (const chart of charts) chart.destroy();
    }
    expect(doc.body.all((node) => (node as TestNode).matches("figure"))).toHaveLength(0);
    expectIdle(doc);
  });
});
