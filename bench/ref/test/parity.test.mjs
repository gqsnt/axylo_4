import { afterAll, beforeAll, describe, it, expect, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import * as shipped from "axylo";
import { line } from "axylo/charts/line";
import { area } from "axylo/charts/area";
import { donut } from "axylo/charts/donut";
import { candlestick } from "axylo/charts/candlestick";
import { interactive } from "axylo/features/interactive";
import { legend } from "axylo/features/chrome";
import { FakeDocument, FakeElement } from "../../../packages/axylo/test/hierarchy/fake-dom.ts";
import { fixture, fixtures } from "../spec/v3/fixtures.mjs";
import { workloads } from "../spec/v3/manifest.mjs";
import { CRAFTED_DESIGN as design, UPLOT_STROKES, lenses } from "../spec/v3/design.mjs";
import { prepare, axyloOptions } from "../adapters/axylo.mjs";
import { pointSymbols } from "../adapters/axylo-features.mjs";
import { prepare as prepareUplot, uplotOptions } from "../adapters/uplot.mjs";
import { chartJsConfig } from "../adapters/chartjs.mjs";
import { prepare as prepareEcharts, echartsOptions } from "../adapters/echarts.mjs";
import { prepare as nullPrepare } from "../adapters/null.mjs";

const box = { width: 720, height: 360 };
const f = fixture("line", 120, 3);

it("passes null gaps to uPlot and borrows finite typed columns in every window", () => {
  const data = fixture("line", 4, 2, 1);
  const [gaps, finite] = data.ys;
  gaps.set([10, NaN, 30, Infinity, -Infinity]);
  const windows = [];
  class UPlot {
    constructor(_, input) {
      windows.push(input);
    }
    setData(input) {
      windows.push(input);
    }
  }
  const handle = prepareUplot({ UPlot }, data, "default", box)({});
  handle.append(1);
  expect(windows.map(([, gapped]) => gapped)).toEqual([
    [10, null, 30, null],
    [null, 30, null, null],
  ]);
  for (const [i, [x, , y]] of windows.entries()) {
    expect(x).toBeInstanceOf(Float64Array);
    expect(x.buffer).toBe(data.x.buffer);
    expect(y).toBeInstanceOf(Float64Array);
    expect(y.buffer).toBe(finite.buffer);
    expect(y.byteOffset).toBe(finite.byteOffset + i * Float64Array.BYTES_PER_ELEMENT);
  }
  expect(gaps[1]).toBeNaN();
});

it("enforces the line default allowlists before adding lifecycle witnesses", () => {
  expect(axyloOptions(f, "default")).toEqual({ data: f.axylo.data });
  expect(uplotOptions(f, "default", box)).toEqual({
    ...box,
    scales: { x: { time: false } },
    series: [{}, ...f.labels.map((label, i) => ({ label, stroke: UPLOT_STROKES[i] }))],
  });
  expect(chartJsConfig(f, "default")).toEqual({
    type: "line",
    data: {
      datasets: f.labels.map((label, i) => ({
        label,
        data: Array.from(f.x, (x, j) => ({ x, y: f.ys[i][j] })),
      })),
    },
    options: { animation: false, scales: { x: { type: "linear" } } },
  });
  const ec = echartsOptions(f, "default");
  expect(ec).toEqual({
    animation: false,
    animationDurationUpdate: 0,
    axisPointer: { animation: false },
    xAxis: { type: "value" },
    yAxis: { type: "value" },
    series: f.labels.map((name, i) => ({
      name,
      type: "line",
      dimensions: ["x", "y"],
      data: Float64Array.from({ length: 240 }, (_, j) => (j % 2 ? f.ys[i][j >> 1] : f.x[j >> 1])),
    })),
  });
  expect(echartsOptions(fixture("area", 4, 1), "default").series[0].areaStyle).toEqual({});
  expect(echartsOptions(fixture("pie"), "default").series[0]).not.toHaveProperty("radius");
  expect(chartJsConfig(fixture("area", 4, 1), "default").data.datasets[0].fill).toBe("origin");
});

it.each(Object.keys(lenses))("disables entry animation in the %s lens", async (lens) => {
  const { recipes } = lenses[lens];
  for (const [arm, configure] of [
    ["chartjs", (fix, config) => chartJsConfig(fix, config).options],
    ["echarts", echartsOptions],
  ]) {
    // Match lenses reuse the peer's default recipe. The adapter also accepts a match name.
    if (!recipes[arm]) continue;
    for (const config of new Set([lens, recipes[arm]])) {
      for (const kind of ["line", "donut"]) {
        const options = configure(fixture(kind), config);
        expect(options.animation).toBe(false);
        if (arm === "echarts") {
          expect(options.animationDurationUpdate).toBe(0);
          if (kind === "line") expect(options.axisPointer.animation).toBe(false);
        }
      }
      if (arm === "echarts")
        expect(configure(fixture("treemap"), config).series[0]).toMatchObject({
          animation: false,
          animationDurationUpdate: 0,
        });
    }
  }
  const { handle } = mount(lens);
  try {
    await handle.ready;
    expect(handle.content().animation).toBe(false);
  } finally {
    handle.destroy();
  }
});

it("limits Axylo dependencies to declared public entry points and ECharts to canvas", () => {
  const pkg = JSON.parse(
    readFileSync(new URL("../../../packages/axylo/package.json", import.meta.url)),
  );
  const dir = new URL("../adapters/", import.meta.url);
  for (const name of readdirSync(dir)) {
    const source = readFileSync(new URL(name, dir), "utf8");
    expect(source).not.toMatch(/echarts-svg|SVGRenderer|packages\/axylo\/src|axylo\/src\//);
    for (const [, spec] of source.matchAll(
      /(?:from\s*|import\s*\(?\s*)["'](axylo(?:\/[^"']+)?)["']/g,
    )) {
      expect(pkg.exports).toHaveProperty([spec === "axylo" ? "." : "." + spec.slice(5)]);
    }
  }
});

it("uses the crafted palette, marks and immediate, data-specific interactions", () => {
  const u = uplotOptions(f, "crafted", box);
  expect(u.series[1]).toMatchObject({
    width: 2,
    stroke: design.palette[0],
    points: { show: false },
  });
  expect(u.cursor.y).toBe(false);
  for (const kind of ["line", "area", "bar", "scatter", "bubble", "donut", "pie", "radar"]) {
    const data = fixture(kind);
    const aligned = ["line", "area", "bar"].includes(kind);
    const cj = chartJsConfig(data, "crafted"),
      ec = echartsOptions(data, "crafted");
    expect(cj.options.animation).toBe(false);
    expect(cj.options.interaction.mode).toBe(aligned ? "index" : "nearest");
    expect(cj.options.plugins.legend.position).toBe("bottom");
    expect(ec).toMatchObject({
      color: design.palette,
      animation: false,
      animationDurationUpdate: 0,
      tooltip: { trigger: aligned ? "axis" : "item", transitionDuration: 0, confine: true },
    });
    if (kind === "line" || kind === "area") {
      expect(cj.data.datasets[0].pointRadius).toBe(0);
      expect(ec.series[0].showSymbol).toBe(false);
    }
  }
  expect(axyloOptions(fixture("scatter"), "match-chartjs").series[0].radius).toBe(3);
  expect(axyloOptions(fixture("candlestick"), "match-echarts")).toMatchObject({
    upColor: "#eb5454",
    downColor: "#47b262",
  });
});

// Extend the library's Node test DOM only with facilities the rendered chart and its observers read.
class Element extends FakeElement {
  get id() {
    return super.id;
  }
  set id(v) {
    this.setAttribute("id", v);
  }
  get className() {
    return this.getAttribute("class") ?? "";
  }
  set className(v) {
    this.setAttribute("class", v);
  }
  classList = {
    add: (c) => {
      if (!this.matches("." + c)) this.className += " " + c;
    },
    remove: (c) => {
      this.className = this.className
        .split(/\s+/)
        .filter((v) => v !== c)
        .join(" ");
    },
  };
  get clientWidth() {
    return box.width;
  }
  get clientHeight() {
    return box.height;
  }
  get parentElement() {
    return this.parentNode;
  }
  get lastElementChild() {
    return this.children.at(-1);
  }
  matches(selector) {
    if (selector.includes(":not([hidden])"))
      return !this.hidden && this.matches(selector.replace(":not([hidden])", ""));
    if (selector.startsWith("[")) return this.hasAttribute(selector.slice(1, -1));
    const [tag, cls] = selector.split(".");
    return (
      (!tag || tag === "*" || this.tagName === tag) &&
      (!cls || this.className.split(/\s+/).includes(cls))
    );
  }
  closest(selector) {
    return this.matches(selector) ? this : (this.parentElement?.closest?.(selector) ?? null);
  }
  querySelectorAll(selector) {
    const matchesChain = (node, chain) => {
      if (!node.matches(chain.at(-1))) return false;
      for (let i = chain.length - 2; i >= 0; i--) {
        node = node.parentElement;
        while (node?.matches && !node.matches(chain[i])) node = node.parentElement;
        if (!node?.matches) return false;
      }
      return true;
    };
    const chains = selector.split(",").map((s) => s.trim().replaceAll(" > ", " ").split(/\s+/));
    return this.all((node) => chains.some((chain) => matchesChain(node, chain)));
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}
class Text extends Element {
  nodeType = 3;
  get data() {
    return this.textContent;
  }
  set data(value) {
    this.textContent = value;
  }
  matches() {
    return false;
  }
}
class Document extends FakeDocument {
  createElement(tag) {
    return new Element(this, tag);
  }
  createElementNS(ns, tag) {
    return new Element(this, tag, ns);
  }
  createTextNode(value) {
    const text = new Text(this, "#text");
    text.data = value;
    return text;
  }
  getElementById(id) {
    return this.documentElement.find((n) => n.id === id);
  }
}
function mount(lens, workload = {}, data = f) {
  const doc = new Document();
  doc.defaultView = {
    getComputedStyle: (node) => ({
      getPropertyValue: () => "",
      stroke: node.getAttribute("stroke"),
    }),
  };
  const host = doc.createElement("section");
  doc.body.append(host);
  const api =
    lens === "default" ? shipped : { line, area, donut, candlestick, interactive, legend };
  const handle = prepare(api, data, lens, box, workload)(host);
  return { host, handle };
}

async function nextRender(handle, update) {
  const before = handle.renderCount();
  update();
  await vi.waitFor(() => expect(handle.renderCount()).toBeGreaterThan(before));
}

it.each([
  ["match-chartjs", "line"],
  ["match-echarts", "line"],
  ["match-chartjs", "area"],
  ["match-echarts", "area"],
])("draws all 120 vertices in one clipped symbol path per %s %s series", async (lens, kind) => {
  const data = fixture(kind, 120, 3);
  const { host, handle } = mount(lens, {}, data);
  let svg;
  try {
    await handle.ready;
    svg = host.querySelector(".axylo-svg");
    const marks = svg.querySelector(".axylo-series");
    const group = svg.querySelector(".axylo-point-symbols");
    const layers = group.querySelectorAll("path.axylo-symbol-layer");
    expect(svg.querySelectorAll("marker")).toHaveLength(0);
    expect(group.getAttribute("clip-path")).toBe(marks.getAttribute("clip-path"));
    expect(layers).toHaveLength(3);
    expect(group.children).toEqual(layers);
    const { series } = axyloOptions(data, lens).data;
    layers.forEach((layer, i) => {
      const line = marks.children[i].querySelector(".axylo-area-line") ?? marks.children[i];
      const { color } = series[i];
      for (const pos of ["start", "mid", "end"])
        expect(line.hasAttribute("marker-" + pos)).toBe(false);
      expect(layer.getAttribute("data-series")).toBe(String(i));
      expect(layer.getAttribute("fill")).toBe(lens === "match-echarts" ? "#fff" : color);
      expect(layer.getAttribute("stroke")).toBe(color);
      expect(layer.getAttribute("stroke-width")).toBe("1");
      expect(layer.getAttribute("fill-opacity")).toBe("1");
      const d = layer.getAttribute("d");
      expect(d.match(/Z/g)).toHaveLength(120);
      const [, x, y] = line.getAttribute("d").match(/^M([^,]+),([^ML]+)/);
      expect(d.startsWith(`M${Number(x) - 3},${y}a3,3 0 1,0 6,0a3,3 0 1,0 -6,0Z`)).toBe(true);
    });

    const legend = host.querySelector(".axylo-legend");
    const button = legend?.querySelectorAll("button")[1];
    if (lens === "match-chartjs") {
      expect(button).toBeDefined();
      legend.dispatch("click", { target: button });
      expect(button.getAttribute("aria-pressed")).toBe("false");
      expect(layers.map((path) => path.getAttribute("display"))).toEqual([null, "none", null]);
    }

    const original = layers[0].getAttribute("d");
    await nextRender(handle, () => handle.resize(640, 320));
    expect(layers[0].getAttribute("d")).not.toBe(original);
    group.querySelectorAll("path").forEach((path, i) => expect(path).toBe(layers[i]));
    expect(group.children).toHaveLength(3);
    if (lens === "match-chartjs") {
      expect(layers[1].getAttribute("display")).toBe("none");
      legend.dispatch("click", { target: button });
      expect(button.getAttribute("aria-pressed")).toBe("true");
      expect(layers[1].getAttribute("display")).toBeNull();
    }
  } finally {
    handle.destroy();
  }
  expect(svg.querySelector(".axylo-point-symbols")).toBeNull();
});

it("deduplicates rounded pixels for dense opaque symbols while preserving separate path runs", () => {
  const doc = new Document();
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  const marks = doc.createElementNS(ns, "g");
  marks.className = "axylo-series";
  marks.setAttribute("clip-path", "url(#plot)");
  const line = doc.createElementNS(ns, "path");
  line.className = "axylo-line";
  line.setAttribute("data-series", "0");
  line.setAttribute("d", "M10,20L10.1,20.2M10,21L-10,-2.5e1");
  marks.append(line);
  svg.append(marks);
  const series = [{ color: "#5070dd" }];
  const off = vi.fn();
  let paint;
  const cleanup = pointSymbols("match-echarts").setup({
    svg,
    element: svg,
    options: () => ({ data: { x: new Float64Array(100_000), series } }),
    chart: {
      on(event, listener) {
        expect(event).toBe("render");
        paint = listener;
        return off;
      },
    },
  });
  try {
    paint();
    const d = svg.querySelector(".axylo-symbol-layer").getAttribute("d");
    expect(d.match(/M[^a]+/g)).toEqual(["M7,20", "M7,21", "M-13,-25"]);
  } finally {
    cleanup();
  }
  expect(off).toHaveBeenCalledOnce();
  expect(svg.querySelector(".axylo-point-symbols")).toBeNull();
});

it("retains the uPlot legend text and vertical grid across unchanged frames", async () => {
  const { host, handle } = mount("match-uplot");
  try {
    await handle.ready;
    const svg = host.querySelector(".axylo-svg");
    const row = host.querySelector(".ref-inline-legend");
    const textNodes = row.querySelectorAll("span").map((span) => span.firstChild);
    const textWrites = textNodes.map((node) => vi.spyOn(node, "data", "set"));
    expect(textNodes.map((node) => node.data)).toEqual(["x: --", "--", "--", "--"]);

    const grid = svg.querySelector(".axylo-grid");
    const verticalPaths = () =>
      grid
        .querySelectorAll("path")
        .filter((path) => path.getAttribute("stroke") === "var(--axylo-grid)");
    expect(verticalPaths()).toHaveLength(1);
    const [path] = verticalPaths();
    const ticks = svg.querySelectorAll(".axylo-x text");
    const { top, height } = handle.bounds();
    expect(path.getAttribute("d")).toBe(
      ticks.map((t) => `M${t.getAttribute("x")},${top}v${height}`).join(""),
    );
    const gridWrites = vi.spyOn(path, "setAttribute");
    const queries = vi.spyOn(svg, "querySelectorAll");

    await nextRender(handle, () => handle.zoom(0, 119));
    svg.dispatch("pointerleave", {});
    expect(textWrites.every((write) => write.mock.calls.length === 0)).toBe(true);
    expect(queries.mock.calls.some(([selector]) => selector.startsWith(".axylo-series"))).toBe(
      false,
    );
    expect(gridWrites).not.toHaveBeenCalled();

    await nextRender(handle, () => handle.resize(640, 320));
    expect(verticalPaths()).toHaveLength(1);
    expect(verticalPaths()[0]).toBe(path);
    expect(gridWrites).toHaveBeenCalledWith("d", expect.any(String));
    expect(textNodes.every((node, i) => row.querySelectorAll("span")[i].firstChild === node)).toBe(
      true,
    );
  } finally {
    handle.destroy();
  }
});

const methods = [
  "bounds",
  "resize",
  "dimensions",
  "zoom",
  "domain",
  "append",
  "window",
  "hoverState",
  "content",
  "projection",
  "destroy",
];
it.each(Object.keys(lenses))(
  "mounts %s through real public Axylo exports and observes chart chrome",
  async (lens) => {
    const { host, handle } = mount(lens);
    try {
      await handle.ready;
      expect(await handle.signal.first).toBe(true);
      for (const k of methods) expect(typeof handle[k]).toBe("function");
      expect(handle.domain()).toEqual([0, 119]);
      expect(handle.content().legendItems).toBe(lens === "match-echarts" ? 0 : 3);
      const svg = host.querySelector(".axylo-svg"),
        p = handle.projection(),
        i = 31;
      svg.dispatch("pointermove", { clientX: p.x(f.x[i]), clientY: p.y(f.ys[0][i]) });
      if (lens === "match-uplot") {
        expect(handle.content().legendX).toBe(i);
        expect(handle.hoverWitness()).toMatchObject({
          tooltipVisible: false,
          guides: 2,
          activeValues: 3,
        });
        expect(handle.hoverState()).toEqual(
          f.ys.map((col) =>
            new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(col[i]),
          ),
        );
        host.querySelector(".ref-inline-legend button").dispatch("click", {});
        expect(handle.hoverState()).toHaveLength(2);
        expect(host.querySelector(".axylo-line").style.display).toBe("none");
      }
      if (lens === "match-chartjs")
        expect(handle.hoverWitness()).toMatchObject({
          tooltipVisible: true,
          activeValues: 1,
          guides: 0,
        });
      if (lens === "crafted")
        expect(handle.hoverWitness()).toMatchObject({
          tooltipVisible: true,
          activeValues: 3,
          guides: 1,
        });
      svg.dispatch("pointerleave", {});
      expect(handle.hoverWitness()).toMatchObject({
        tooltipVisible: false,
        guides: 0,
        activeValues: 0,
      });
    } finally {
      handle.destroy();
    }
    expect(host.children).toHaveLength(0);
  },
);
it("observes the committed crafted zoom and sliding window", async () => {
  for (const operation of ["stream", "zoom"]) {
    const fix = fixture("line", 600, 1, operation === "stream" ? 2 : 0);
    const { handle } = mount("crafted", { operation }, fix);
    try {
      await handle.ready;
      if (operation === "zoom") {
        handle.zoom(25, 510);
        expect(handle.domain()).toEqual([25, 510]);
      } else {
        handle.append(1);
        handle.append(2);
        expect(handle.window()).toEqual([600, 601]);
      }
    } finally {
      handle.destroy();
    }
  }
});
it("implements the null control with no hover or projection", () => {
  const h = nullPrepare({}, f, "default", box)({});
  for (const k of methods) expect(typeof h[k]).toBe("function");
  h.append(3);
  expect(h.window()).toEqual([120, 122]);
  expect(h.hoverState()).toBeNull();
  expect(h.projection()).toBeNull();
  h.destroy();
});

it("mounts both peer recipes with the driver's constructor signature and updates the chart", async () => {
  const { prepare: mountUplot } = await import("../adapters/uplot.mjs");
  const { prepare: mountChart } = await import("../adapters/chartjs.mjs");
  const { prepare: mountEcharts } = await import("../adapters/echarts.mjs");
  const data = fixture("line", 6, 2, 2);
  for (const config of ["default", "crafted"]) {
    const doc = new Document();
    const host = doc.createElement("section");
    doc.body.append(host);
    const updates = [],
      initArgs = [];
    // Capture only the library calls used by this driver sequence. Product imports and
    // component registrations are independently compiled by the production bundler test.
    class UPlot {
      constructor(options, initial) {
        this.root = doc.createElement("div");
        host.append(this.root);
        this.data = initial;
        this.scales = { x: {} };
        this.series = options.series;
        this.axes = [];
        this.cursor = {};
        this.legend = {};
        this.setSize(options);
        options.hooks.drawSeries[0](this, 1);
        options.hooks.ready[0]();
      }
      setData(input) {
        this.data = input;
      }
      setSize({ width, height }) {
        Object.assign(this, { width, height });
      }
      setScale(_, range) {
        this.scales.x = range;
      }
      destroy() {
        this.root.remove();
      }
    }
    class Chart {
      constructor(_, options) {
        this.data = options.data;
        this.options = options.options;
        this.scales = { x: { ticks: [], options: { grid: { display: true } } } };
        this.resize(box.width, box.height);
        options.plugins[0].afterDraw(this);
        options.plugins[0].afterRender();
        if (config === "default")
          expect(this.options).toEqual({ animation: false, scales: { x: { type: "linear" } } });
        this.options.plugins ??= {};
      }
      getDatasetMeta() {
        return { data: [{ hasValue: () => true }] };
      }
      resize(width, height) {
        Object.assign(this, { width, height });
      }
      update(...args) {
        updates.push(args);
        Object.assign(this.scales.x, this.options.scales.x);
      }
      destroy() {}
    }
    const init = (...args) => {
      initArgs.push(args);
      const events = new Map();
      let option,
        range,
        size = box;
      const model = {
        get: (name) => option[name],
        // Series options inherit the global ones, as in ECharts.
        getSeries: () =>
          option.series.map((series) => ({ get: (name) => series[name] ?? option[name] })),
        getSeriesByIndex: () => ({
          getData: () => ({ count: () => 6, getItemGraphicEl: () => null }),
          getRawData: () => ({
            count: () => option.series[0].data.length,
            get: (_, i) => option.series[0].data[i][0],
          }),
        }),
        getComponent: (name) =>
          ["xAxis", "yAxis"].includes(name)
            ? { axis: { scale: { getExtent: () => range, getTicks: () => [] } }, get: () => false }
            : null,
      };
      return {
        on: (name, fn) => events.set(name, fn),
        getModel: () => model,
        getViewOfSeriesModel: () => ({
          group: {
            childrenRef: () => [
              { type: "path", shouldBePainted: () => true, getBoundingRect: () => box },
            ],
          },
        }),
        setOption(input) {
          if (!option) option = input;
          else if (input.xAxis) {
            range = [input.xAxis.min, input.xAxis.max];
            expect(input).toEqual({ xAxis: { min: 1, max: 4 } });
          } else option.series = input.series;
          events.get("rendered")();
          events.get("finished")();
        },
        resize: (b) => {
          size = b;
        },
        getWidth: () => size.width,
        getHeight: () => size.height,
        dispose() {},
      };
    };
    for (const [arm, mount, api] of [
      ["uplot", mountUplot, { UPlot }],
      ["chartjs", mountChart, { Chart }],
      ["echarts", mountEcharts, { init }],
    ]) {
      const h = mount(api, data, config, box, { operation: "stream" }, arm)(host);
      try {
        expect(await h.signal.first).toBe(true);
        await h.signal.done;
        expect(h.content().animation).toBe(false);
        for (const k of methods) expect(typeof h[k]).toBe("function");
        h.resize(470, 250);
        expect(h.dimensions()).toEqual([470, 250]);
        h.zoom(1, 4);
        expect(h.domain()).toEqual([1, 4]);
        h.append(1);
        expect(h.window()).toEqual([6, 6]);
      } finally {
        h.destroy();
      }
    }
    expect(initArgs).toEqual([[host, null, { renderer: "canvas" }]]);
    expect(updates).toEqual([[], []]);
    expect(host.children).toHaveLength(0);
  }
});

it.each([
  ["default", "donut"],
  ["match-chartjs", "donut"],
  ["match-echarts", "candlestick"],
  ["crafted", "donut"],
  ["crafted", "candlestick"],
])("mounts the %s %s encoding with production exports", async (lens, kind) => {
  const { host, handle } = mount(lens, {}, fixture(kind));
  try {
    await handle.ready;
    handle.check();
    expect(await handle.signal.first).toBe(true);
    expect(host.querySelector(".axylo-svg").children.length).toBeGreaterThan(0);
    if (kind === "donut" && lens !== "default") expect(handle.content().legendItems).toBe(8);
  } finally {
    handle.destroy();
  }
});

describe("uPlot first commit with the installed peer", () => {
  // uPlot runs its own sizing, data paths and microtask hooks. Only browser primitives are stubbed.
  class Path {
    moveTo() {}
    lineTo() {}
    rect() {}
    arc() {}
  }
  const context = Object.fromEntries(
    [
      "beginPath",
      "clearRect",
      "clip",
      "fill",
      "fillText",
      "lineTo",
      "moveTo",
      "restore",
      "save",
      "setLineDash",
      "stroke",
      "translate",
    ].map((method) => [method, () => {}]),
  );
  class PlotDocument extends Document {
    createElement(tag) {
      const el = super.createElement(tag);
      el.classList.contains = (c) => el.matches("." + c);
      el.childNodes = el.children;
      if (tag === "td") Object.defineProperty(el, "firstChild", { value: { nodeValue: "--" } });
      if (tag === "canvas") el.getContext = () => context;
      el.getBoundingClientRect = () => ({
        left: 0,
        top: 0,
        width: parseFloat(el.style.width) || 0,
        height: el.style.height ? parseFloat(el.style.height) : el.matches(".u-legend") ? 186 : 0,
      });
      return el;
    }
  }
  const doc = new PlotDocument();
  let Peer;
  beforeAll(async () => {
    vi.stubGlobal("document", doc);
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("HTMLElement", Element);
    vi.stubGlobal("devicePixelRatio", 1);
    vi.stubGlobal("matchMedia", () => new EventTarget());
    vi.stubGlobal("Path2D", Path);
    Peer = (await import("uplot")).default;
  });
  afterAll(() => vi.unstubAllGlobals());

  for (const tier of ["default", "crafted"]) {
    it.each([
      ["line-3x120", 720, 360],
      ["hover-3x120-multi", 720, 360],
      ["memory-24x-line", 350, 200],
      ["memory-24x-line", 240, 120],
    ])(tier + " %s at %i×%i", async (id, width, height) => {
      const w = workloads.find((w) => w.id === id);
      const data = fixtures(w);
      const charts = [];
      function UPlot(...args) {
        const chart = new Peer(...args);
        vi.spyOn(chart, "setSize");
        charts.push(chart);
        return chart;
      }
      const hosts = data.map(() => doc.body.appendChild(doc.createElement("section")));
      const handles = data.map((fix, i) =>
        prepareUplot({ UPlot }, fix, tier, { width, height }, w)(hosts[i]),
      );
      try {
        // Both signals must resolve before the next task, independent of CI clock speed.
        const commits = Promise.all(
          handles.map(({ signal }) => Promise.all([signal.first, signal.done])),
        );
        expect(await Promise.race([commits, new Promise((ok) => setImmediate(ok))])).toEqual(
          Array(data.length).fill([true, undefined]),
        );
        expect(charts).toHaveLength(data.length);
        for (const [i, h] of handles.entries()) {
          expect(charts[i].setSize).not.toHaveBeenCalled();
          const canvas = hosts[i].querySelector("canvas");
          expect([canvas.width, canvas.height]).toEqual([width, height - 32]);
          expect(h.bounds().height).toBeGreaterThan(0);
          expect(h.dimensions()).toEqual([width, height]);
          expect(h.signal.revision).toBe(3);
        }
        if (w.operation === "hover") {
          charts[0].setCursor({ left: 80, top: 50 });
          expect(handles[0].hoverState()).toHaveLength(3);
          expect(handles[0].content().tooltipVisible).toBe(tier === "crafted");
        }
        handles[0].resize(240, 120);
        await Promise.resolve();
        expect(hosts[0].querySelector("canvas").height).toBe(88);
        expect(handles[0].dimensions()).toEqual([240, 120]);
      } finally {
        handles.forEach((h) => h.destroy());
        hosts.forEach((host) => host.remove());
      }
    });
  }

  it("settles an empty first commit without reporting a data draw", async () => {
    const host = doc.createElement("section");
    const handle = prepareUplot({ UPlot: Peer }, fixture("line", 0, 3), "default", box)(host);
    try {
      expect(await Promise.all([handle.signal.first, handle.signal.done])).toEqual([
        false,
        undefined,
      ]);
    } finally {
      handle.destroy();
    }
  });
});

it("formats crafted ECharts values and keeps pie and donut labels inside the legend", () => {
  for (const kind of ["pie", "donut"]) {
    const data = fixture(kind);
    const option = echartsOptions(data, "crafted");
    expect(option.series[0]).toMatchObject({ label: { show: false }, labelLine: { show: false } });
    expect(option.legend.bottom).toBe(0);
    expect(echartsOptions(data, "default").series[0]).not.toHaveProperty("label");
  }
  const format = echartsOptions(f, "crafted").tooltip.valueFormatter;
  expect([44.93417514193832, 68.1234, 83.79999, "Series 1", null].map(format)).toEqual([
    "44.9",
    "68.1",
    "83.8",
    "Series 1",
    "",
  ]);
  expect(format([44.93417514193832, 68.1234])).toBe("44.9  68.1");
});

it("witnesses ECharts tooltip content at hover and its disappearance on leave", () => {
  const doc = new Document();
  const host = doc.createElement("section");
  const tip = doc.createElement("div");
  tip.className = "ref-echarts-tip";
  host.append(tip);
  let visible = true;
  tip.checkVisibility = () => visible;
  Object.defineProperties(tip, {
    offsetWidth: { get: () => 110 },
    offsetHeight: { get: () => 60 },
  });
  const init = () => ({
    on() {},
    setOption() {},
    dispose() {},
    getModel: () => ({ getComponent: () => null, get: () => false, getSeries: () => [] }),
  });
  const h = prepareEcharts({ init }, f, "crafted", box)(host);
  try {
    expect(h.content().tooltipVisible).toBe(false);
    tip.textContent = "Series 1  44.9";
    expect(h.content().tooltipVisible).toBe(true);
    visible = false;
    expect(h.content().tooltipVisible).toBe(false);
  } finally {
    h.destroy();
  }
});

it("uses the revision's base CSS export only for chart-only subpath consumers", async () => {
  const { bundler, consumerRecipes } = await import("../runtime/bundles.mjs");
  const { fileURLToPath } = await import("node:url");
  const dir = new URL("../../../packages/axylo/", import.meta.url);
  const { exports } = JSON.parse(readFileSync(new URL("package.json", dir)));
  // Both manifest shapes must be buildable even when the checkout predates base.css.
  const { "./base.css": base = exports["./style.css"], ...legacy } = exports;
  for (const hasBase of [false, true]) {
    const compile = bundler({
      pkgDir: fileURLToPath(dir),
      manifest: { exports: hasBase ? { ...legacy, "./base.css": base } : legacy },
    });
    for (const r of consumerRecipes.filter((r) => r.arm === "axylo")) {
      const { entry } = await compile.consumer(r);
      const css = r.config === "lean" && hasBase ? "base.css" : "style.css";
      expect(entry.match(/^import "axylo\/.+\.css";$/gm)).toEqual([`import "axylo/${css}";`]);
    }
    const match = await compile("match-uplot", "axylo", { charts: ["line"] });
    expect(match.entry).toContain('import "axylo/style.css";');
  }
});

it("builds adapter-free consumer recipes separately from the timed bytes", async () => {
  const { bundler, consumerRecipes, sizeRow } = await import("../runtime/bundles.mjs");
  const { fileURLToPath } = await import("node:url");
  const dir = new URL("../../../packages/axylo/", import.meta.url);
  const compile = bundler({
    pkgDir: fileURLToPath(dir),
    manifest: JSON.parse(readFileSync(new URL("package.json", dir))),
  });
  expect(consumerRecipes.map((r) => [r.arm, r.group])).toEqual([
    ["axylo", "line"],
    ["axylo", "line"],
    ["axylo", "line+interactive+legend"],
    ["axylo", "line+interactive+legend+stream+zoom"],
    ["axylo", "12-mixed"],
    ["axylo", "8-specialty"],
    ["axylo", "package-wide"],
    ["uplot", "line"],
    ["chartjs", "auto"],
    ["chartjs", "line"],
    ["chartjs", "12-mixed"],
    ["echarts", "package-wide"],
    ["echarts", "line"],
    ["echarts", "12-mixed"],
    ["echarts", "8-specialty"],
  ]);
  for (const r of consumerRecipes) {
    const b = await compile.consumer(r);
    expect(b.entry).not.toContain("adapters/");
    expect(b.css.toString()).not.toContain(".ref-crafted");
    expect(b.scope).toBe("consumer");
    expect(b.js.length).toBeGreaterThan(0);
    if (r.arm === "axylo" || r.arm === "uplot") expect(b.css.length).toBeGreaterThan(0);
    if (r.arm === "chartjs" && r.config === "crafted") expect(b.entry).toContain("Chart.register(");
    if (r.arm === "echarts" && r.config === "crafted")
      expect(b.entry).toContain('from "echarts/core"');
  }
  const harness = await compile("default", "axylo", { charts: ["line"] });
  const consumer = await compile.consumer(consumerRecipes[0]);
  expect(harness.artifactHash).not.toBe(consumer.artifactHash);
  for (const b of [consumer, harness]) {
    const row = sizeRow(b, { v8Clock: "thread", v8CompileMs: 0.5, v8EvaluateMs: 1.5 });
    expect(row).toMatchObject({
      scope: b.scope,
      group: "line",
      arm: "axylo",
      config: "default",
      artifactHash: b.artifactHash,
      v8ClockSource: "thread",
      v8CompileMs: 0.5,
      v8EvaluateMs: 1.5,
      recipes: [{ arm: "axylo", config: "default", bundleGroup: "line" }],
    });
    expect(row.totalGzipBytes).toBe(row.jsGzipBytes + row.cssGzipBytes);
    expect(row.totalBrotliBytes).toBe(row.jsBrotliBytes + row.cssBrotliBytes);
  }
}, 120000);

it("audits series-level ECharts animation against the locked ECharts build", async () => {
  const echarts = await import("echarts");
  const host = { querySelector: () => null };
  // Real ECharts model behind the adapter: SSR renders synchronously in Node, so content() reads live options.
  const audit = (fix, series) => {
    const init = () => {
      const chart = echarts.init(null, null, { renderer: "svg", ssr: true, ...box });
      const setOption = chart.setOption.bind(chart);
      chart.setOption = (option, ...rest) =>
        setOption(
          series ? { ...option, series: option.series.map((s) => ({ ...s, ...series })) } : option,
          ...rest,
        );
      return chart;
    };
    const h = prepareEcharts({ init }, fix, "default", box)(host);
    try {
      return h.content().animation;
    } finally {
      h.destroy();
    }
  };
  // Treemap defaults to animation: true at series level; the adapter's override must win.
  expect(audit(fixture("treemap"))).toBe(false);
  expect(audit(fixture("line"))).toBe(false);
  // A series that opts back in under global animation: false is motion and must be reported.
  expect(audit(fixture("line"), { animation: true })).toBe(true);
  expect(audit(fixture("treemap"), { animation: true })).toBe(true);
});
