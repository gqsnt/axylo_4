import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { runInThisContext } from "node:vm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { cartesianDriver } from "../src/charts/cartesian";
import { chordDriver } from "../src/charts/chord";
import { donutDriver } from "../src/charts/donut";
import { graphDriver } from "../src/charts/graph";
import { line, lineDriver, type LineOptions, type LineState } from "../src/charts/line";
import { parallelDriver } from "../src/charts/parallel";
import { radarDriver } from "../src/charts/radar";
import { sankeyDriver } from "../src/charts/sankey";
import { treeDriver } from "../src/charts/tree";
import { stream } from "../src/features/stream";
import { zoom } from "../src/features/zoom";
import type { ChartDriver, ThemeRoot } from "../src/shell/contracts";
import { DIRTY_THEME, internalsOf, mountChart, svgOf } from "../src/shell/runtime";
import { servicesFor } from "../src/shell/services";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

type Listener = EventListenerOrEventListenerObject;
type Observer = {
  readonly targets: Map<object, MutationObserverInit>;
  readonly notify: () => void;
};

class TestElement extends FakeElement {
  readonly events = new EventTarget();
  readonly added: [type: string, listener: Listener][] = [];
  readonly removed: [type: string, listener: Listener][] = [];

  constructor(
    readonly doc: TestDocument,
    tag: string,
    namespace?: string,
  ) {
    super(doc, tag, namespace);
  }

  get localName(): string {
    return this.tagName;
  }
  get parentElement(): FakeElement | null {
    return this.parentNode;
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
  override get id(): string {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  override get clientWidth(): number {
    return 640;
  }
  override get clientHeight(): number {
    return 300;
  }

  override setAttribute(name: string, value: string): void {
    super.setAttribute(name, value);
    this.doc.attributeChanged(this, name);
  }

  override addEventListener(type: string, listener: Listener): void {
    this.added.push([type, listener]);
    this.events.addEventListener(type, listener);
  }

  override removeEventListener(type: string, listener: Listener): void {
    this.removed.push([type, listener]);
    this.events.removeEventListener(type, listener);
  }
}

class TestDocument extends FakeDocument {
  override readonly documentElement = new TestElement(this, "html");
  readonly observers: Observer[] = [];
  private readonly pendingMutations = new Set<Observer>();
  private readonly frames = new Map<number, () => void>();
  private nextFrame = 0;
  deliveries = 0;
  readonly properties = vi.fn((root: FakeElement, name: string) => {
    if (name === "--axylo-stylesheet") return root.getAttribute("data-no-styles") ? "" : "1";
    return name === "--axylo-series-1" ? (root.getAttribute("data-theme") ?? "red") : "";
  });
  readonly getComputedStyle = vi.fn((root: FakeElement) => ({
    getPropertyValue: (name: string) => this.properties(root, name),
  }));
  readonly media = {
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  readonly matchMedia = vi.fn(() => this.media);

  constructor() {
    super();
    this.documentElement.append(this.body);
    const doc = this;
    Object.defineProperty(this, "defaultView", {
      value: {
        getComputedStyle: this.getComputedStyle,
        matchMedia: this.matchMedia,
        requestAnimationFrame: (callback: () => void) => {
          const id = ++this.nextFrame;
          this.frames.set(id, callback);
          return id;
        },
        cancelAnimationFrame: (id: number) => this.frames.delete(id),
        MutationObserver: class {
          private readonly targets = new Map<object, MutationObserverInit>();

          constructor(notify: () => void) {
            doc.observers.push({ targets: this.targets, notify });
          }

          observe(target: object, options: MutationObserverInit): void {
            this.targets.set(target, options);
          }

          disconnect(): void {
            this.targets.clear();
          }
        },
      },
    });
  }

  override createElement(tag: string): TestElement {
    return new TestElement(this, tag);
  }
  override createElementNS(ns: string, tag: string): TestElement {
    return new TestElement(this, tag, ns);
  }

  get document(): Document {
    return this as unknown as Document;
  }

  createHost(): HTMLElement {
    const host = this.createElement("div");
    this.body.append(host);
    return host as unknown as HTMLElement;
  }

  attributeChanged(target: TestElement, name: string): void {
    for (const observer of this.observers) {
      const options = observer.targets.get(target);
      if (
        !options?.attributes ||
        (options.attributeFilter && !options.attributeFilter.includes(name))
      )
        continue;
      this.pendingMutations.add(observer);
    }
  }

  // Deliver only mutations registered for the target and attribute, then run the scheduled frame.
  flush(): void {
    for (const observer of this.pendingMutations) {
      if (!observer.targets.size) continue;
      this.deliveries++;
      observer.notify();
    }
    this.pendingMutations.clear();
    const scheduled = [...this.frames.values()];
    this.frames.clear();
    for (const render of scheduled) render();
  }
}

const lineOptions: LineOptions = {
  data: { x: Float64Array.of(0, 2, 4), series: [{ values: Float64Array.of(1, 3, 2) }] },
  xAxis: { ticks: (min, max) => [min, max] },
  yDomain: [0, 4],
};

type Production = { mountChart: typeof mountChart; servicesFor: typeof servicesFor };
let production: Production;

beforeAll(async () => {
  // Vite defines __DEV__ as true for the Node suite. Compile the same shell with the production flag.
  const { outputFiles } = await build({
    stdin: {
      contents: `
        export { mountChart } from "./packages/axylo/src/shell/runtime.ts";
        export { servicesFor } from "./packages/axylo/src/shell/services.ts";
      `,
      resolveDir: fileURLToPath(new URL("../../../", import.meta.url)),
      loader: "ts",
    },
    bundle: true,
    format: "cjs",
    platform: "node",
    target: "es2022",
    define: { __DEV__: "false" },
    write: false,
  });
  const module = { exports: {} };
  const load = runInThisContext(`(module) => { ${outputFiles[0]!.text}\n }`) as (
    module: object,
  ) => void;
  load(module);
  production = module.exports as Production;
});

function observedMount<O, S, P, D>(
  doc: TestDocument,
  driver: ChartDriver<O, S, P, D>,
  options: NoInfer<O>,
  mount = mountChart,
  theme?: ThemeRoot,
) {
  const render = vi.fn(driver.measureAndRender);
  const chart = mount(
    doc.createHost(),
    { ...driver, measureAndRender: render },
    { options, theme },
  );
  return { chart, render };
}

function fixture<O, S, P, D>(driver: ChartDriver<O, S, P, D>, options: NoInfer<O>) {
  return {
    name: driver.kind,
    create: (doc: TestDocument) => observedMount(doc, driver, options, production.mountChart),
  };
}

describe("CSS-only mounts", () => {
  it.each([
    fixture(lineDriver, lineOptions),
    fixture(donutDriver, {
      data: [
        { label: "A", value: 3 },
        { label: "B", value: 2 },
      ],
    }),
    fixture(radarDriver, { axes: ["X", "Y", "Z"], series: [{ values: [2, 1, 3] }] }),
    fixture(sankeyDriver, { links: [{ source: "A", target: "B", value: 3 }] }),
    fixture(chordDriver, {
      labels: ["A", "B"],
      matrix: [
        [0, 3],
        [2, 0],
      ],
    }),
    fixture(treeDriver, { data: { label: "Root", children: [{ label: "Leaf", value: 1 }] } }),
    fixture(graphDriver, {
      nodes: [{ id: "a" }, { id: "b" }],
      edges: [{ source: "a", target: "b" }],
      layout: "grid",
    }),
    fixture(parallelDriver, {
      dimensions: [
        { label: "X", values: [2] },
        { label: "Y", values: [3] },
      ],
    }),
  ])(
    "$name skips production style reads, observers, and renders on a theme change",
    async ({ create }) => {
      const doc = new TestDocument();
      const { chart, render } = create(doc);
      try {
        await chart.ready;
        const services = production.servicesFor(doc.document);
        expect(services.counts()).toEqual({ size: 0, theme: 0, detach: 1, pending: 0 });
        // This realm has no custom element registry, so the independent detach fallback is expected.
        expect(doc.observers.map(({ targets }) => [...targets.values()])).toEqual([
          [{ childList: true, subtree: true }],
        ]);
        expect(render).toHaveBeenCalledTimes(1);
        const theme = render.mock.calls[0]![1].theme;
        expect(theme).toEqual({ values: {}, forcedColors: false });
        expect(Object.isFrozen(theme)).toBe(true);
        expect(Object.isFrozen(theme.values)).toBe(true);
        doc.documentElement.setAttribute("class", "dark");
        doc.documentElement.setAttribute("data-theme", "blue");
        doc.flush();
        expect(doc.deliveries).toBe(0);
        expect(render).toHaveBeenCalledTimes(1);
        expect(doc.getComputedStyle).not.toHaveBeenCalled();
        expect(doc.matchMedia).not.toHaveBeenCalled();
        chart.resize(800, 450);
        doc.flush();
        expect(render).toHaveBeenCalledTimes(2);
        expect(render.mock.calls[1]![1].theme).toBe(theme);
        expect(doc.getComputedStyle).not.toHaveBeenCalled();
      } finally {
        chart.destroy();
      }
      expect(doc.observers.every(({ targets }) => !targets.size)).toBe(true);
    },
  );

  it("probes only the stylesheet marker in the first dev read phase", async () => {
    const doc = new TestDocument();
    const { chart, render } = observedMount(doc, lineDriver, lineOptions);
    try {
      await chart.ready;
      expect(doc.getComputedStyle.mock.invocationCallOrder[0]).toBeLessThan(
        render.mock.invocationCallOrder[0]!,
      );
      expect(doc.properties.mock.calls).toEqual([[doc.documentElement, "--axylo-stylesheet"]]);
      chart.resize(800, 450);
      doc.flush();
      expect(render).toHaveBeenCalledTimes(2);
      expect(doc.getComputedStyle).toHaveBeenCalledTimes(1);
      expect(servicesFor(doc.document).counts().theme).toBe(0);
    } finally {
      chart.destroy();
    }
  });
});

const customDriver: ChartDriver<null, null, never> = {
  kind: "custom",
  prepare: () => ({ ok: true, state: null, dirty: 1 }),
  measureAndRender: (_state, env, svg) =>
    svg.setAttribute("fill", env.theme.values["--axylo-series-1"]!),
  summary: () => "Custom chart",
  readPoint: () => null,
  navigate: () => -1,
  table: () => ({ columns: [], rows: [], page: 0, pageSize: 20, total: 0 }),
};

describe("theme subscribers", () => {
  it("updates both Cartesian paint and untagged drivers from the shared theme snapshot", async () => {
    const doc = new TestDocument();
    const cartesian = observedMount(doc, cartesianDriver, {
      layers: [{ kind: "bar", x: [0, 1], y: [2, 3] }],
    });
    const custom = observedMount(doc, customDriver, null);
    try {
      await Promise.all([cartesian.chart.ready, custom.chart.ready]);
      const svg = svgOf(cartesian.chart) as unknown as TestElement;
      const paint = () =>
        svg.find((e) => e.getAttribute("fill") === "red" || e.getAttribute("fill") === "blue");
      expect(paint()?.getAttribute("fill")).toBe("red");
      expect(svgOf(custom.chart)?.getAttribute("fill")).toBe("red");
      expect(doc.getComputedStyle).toHaveBeenCalledTimes(1);
      expect(servicesFor(doc.document).counts().theme).toBe(2);
      expect(doc.media.addEventListener).toHaveBeenCalledTimes(1);
      doc.documentElement.setAttribute("class", "dark");
      doc.documentElement.setAttribute("data-theme", "blue");
      doc.flush();
      expect(doc.deliveries).toBe(1);
      expect(doc.getComputedStyle).toHaveBeenCalledTimes(2);
      expect(paint()?.getAttribute("fill")).toBe("blue");
      expect(svgOf(custom.chart)?.getAttribute("fill")).toBe("blue");
      const [, cartesianEnv, , cartesianMask] = cartesian.render.mock.calls[1]!;
      expect(cartesianMask).toBe(DIRTY_THEME);
      const [, customEnv, , customMask] = custom.render.mock.calls[1]!;
      expect(customMask).toBe(DIRTY_THEME);
      expect(customEnv.theme).toBe(cartesianEnv.theme);
      expect(customEnv.theme.values["--axylo-series-1"]).toBe("blue");
    } finally {
      cartesian.chart.destroy();
      custom.chart.destroy();
    }
    expect(servicesFor(doc.document).counts().theme).toBe(0);
    expect(doc.media.removeEventListener).toHaveBeenCalledTimes(1);
    expect(doc.observers.every(({ targets }) => !targets.size)).toBe(true);
  });

  it("uses an explicit ThemeRoot for a CSS-only driver and skips geometry on a theme-only frame", async () => {
    const doc = new TestDocument();
    const element = doc.createElement("section");
    doc.body.append(element);
    const theme = {
      element: element as unknown as Element,
      read: vi.fn(() => ({
        values: {
          "--axylo-stylesheet": "1",
          "--axylo-series-1": element.getAttribute("data-theme") ?? "red",
        },
        forcedColors: true,
      })),
      invalidate: vi.fn(),
    } satisfies ThemeRoot;
    const format = vi.fn(String);
    const { chart, render } = observedMount(
      doc,
      lineDriver,
      {
        ...lineOptions,
        xAxis: { ...lineOptions.xAxis, format },
      },
      mountChart,
      theme,
    );
    try {
      await chart.ready;
      expect(render.mock.calls[0]![1].theme.values["--axylo-series-1"]).toBe("red");
      expect(format).toHaveBeenCalled();
      format.mockClear();
      expect(servicesFor(doc.document).counts().theme).toBe(1);
      doc.documentElement.setAttribute("data-theme", "ignored");
      doc.flush();
      expect(doc.deliveries).toBe(0);
      expect(render).toHaveBeenCalledTimes(1);
      element.setAttribute("data-theme", "green");
      doc.flush();
      expect(doc.deliveries).toBe(1);
      expect(theme.invalidate).toHaveBeenCalledTimes(1);
      expect(theme.read).toHaveBeenCalledTimes(2);
      const [, env, , dirty] = render.mock.calls[1]!;
      expect(dirty).toBe(DIRTY_THEME);
      expect(env.theme).toBe(theme.read.mock.results[1]!.value);
      expect(env.theme.values["--axylo-series-1"]).toBe("green");
      expect(env.theme.forcedColors).toBe(true);
      expect(format).not.toHaveBeenCalled();
      expect(doc.getComputedStyle).not.toHaveBeenCalled();
    } finally {
      chart.destroy();
    }
  });
});

it("keeps line path strings out of state after initial paint, X-only zoom, and a fast stream patch", async () => {
  const doc = new TestDocument();
  const chart = line(doc.createHost(), lineOptions, { features: [zoom(), stream({ keep: 3 })] });
  try {
    await chart.ready;
    const svg = svgOf(chart)!;
    const state = () => internalsOf(chart)!.state() as LineState;
    const path = svg.children[4]!.children[0]!;
    const xTicks = () => Array.from(svg.children[2]!.children, (tick) => tick.textContent);
    const grid = vi.spyOn(svg.children[1]!.children[0]!, "setAttribute");
    // The 640 × 300 host gives x = [48, 628] and an inverted y = [272, 12].
    expect(path.getAttribute("d")).toBe("M48,207L338,77L628,142");
    expect(xTicks()).toEqual(["0", "4"]);
    expect(state().spec).toBeTruthy();
    expect(state().spec).not.toHaveProperty("paths");
    const initialPlot = state().plot;

    chart.zoom.setDomain([0, 8]);
    doc.flush();
    expect(path.getAttribute("d")).toBe("M48,207L193,77L338,142");
    expect(xTicks()).toEqual(["0", "8"]);
    expect(grid).not.toHaveBeenCalled();
    expect(state().plot).toBe(initialPlot);
    expect(state().spec).not.toHaveProperty("paths");

    chart.zoom.reset();
    doc.flush();
    const before = state();
    chart.stream.appendBatch([2, 4, 6], [[3, 2, 4]]);
    expect(state()).toBe(before);
    expect(state().n).toBe(3);
    expect(state().spec).not.toHaveProperty("paths");
    expect(path.getAttribute("d")).toBe("M48,77L338,142L628,12");
    expect(xTicks()).toEqual(["2", "6"]);
    chart.stream.append(8, 1);
    expect(state()).toBe(before);
    expect(state().spec).not.toHaveProperty("paths");
    expect(path.getAttribute("d")).toBe("M48,142L338,12L628,207");
    expect(xTicks()).toEqual(["4", "8"]);
    expect(grid).not.toHaveBeenCalled();
  } finally {
    chart.destroy();
  }
});

it("shares one SVG input listener and removes it on destroy", async () => {
  const doc = new TestDocument();
  const { chart } = observedMount(doc, lineDriver, lineOptions);
  try {
    await chart.ready;
    const svg = svgOf(chart) as unknown as TestElement;
    expect(svg.added.map(([type]) => type)).toEqual(["keydown", "pointerdown"]);
    const listener = svg.added[0]![1];
    expect(listener).toBe(svg.added[1]![1]);
    expect(listener).toHaveProperty("handleEvent", expect.any(Function));
    svg.events.dispatchEvent(new Event("pointerdown"));
    expect(doc.activeElement).toBe(svg);
    const key = Object.assign(new Event("keydown", { cancelable: true }), { key: "ArrowRight" });
    expect(svg.events.dispatchEvent(key)).toBe(false);
    expect(chart.readout()?.index).toBe(0);
    chart.destroy();
    expect(svg.removed).toEqual(svg.added);
    doc.activeElement = null;
    svg.events.dispatchEvent(new Event("pointerdown"));
    expect(doc.activeElement).toBeNull();
    const later = Object.assign(new Event("keydown", { cancelable: true }), { key: "ArrowRight" });
    expect(svg.events.dispatchEvent(later)).toBe(true);
    expect(chart.readout()?.index).toBe(0);
  } finally {
    chart.destroy();
  }
});

it("reports the dev hint before readiness and rolls back if the diagnostic sink throws", async () => {
  vi.resetModules();
  const runtime = await import("../src/shell/runtime");
  const services = await import("../src/shell/services");
  const doc = new TestDocument();
  doc.documentElement.setAttribute("data-no-styles", "true");
  const host = doc.createHost();
  const report = vi.fn(() => {
    throw new Error("Sink rejected the stylesheet hint");
  });
  const chart = runtime.mountChart(host, lineDriver, { options: lineOptions, sink: { report } });
  const svg = runtime.svgOf(chart) as unknown as TestElement;
  await expect(chart.ready).rejects.toThrow("Sink rejected the stylesheet hint");
  expect(report).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ code: "AX199", severity: "hint" }),
  );
  expect(doc.properties.mock.calls).toEqual([[doc.documentElement, "--axylo-stylesheet"]]);
  expect(host.children).toHaveLength(0);
  expect(svg.removed).toEqual(svg.added);
  expect(services.servicesFor(doc.document).counts()).toEqual({
    size: 0,
    theme: 0,
    detach: 0,
    pending: 0,
  });

  const retry = runtime.mountChart(host, lineDriver, { options: lineOptions });
  await retry.ready;
  expect(doc.getComputedStyle).toHaveBeenCalledTimes(1);
  retry.destroy();
});
