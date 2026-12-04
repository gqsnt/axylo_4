import { it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import * as shipped from "axylo";
import { line } from "axylo/charts/line";
import { donut } from "axylo/charts/donut";
import { candlestick } from "axylo/charts/candlestick";
import { interactive } from "axylo/features/interactive";
import { legend } from "axylo/features/chrome";
import { FakeDocument, FakeElement } from "../../../packages/axylo/test/hierarchy/fake-dom.ts";
import { fixture } from "../spec/v3/fixtures.mjs";
import { CRAFTED_DESIGN as design, UPLOT_STROKES, lenses } from "../spec/v3/design.mjs";
import { prepare, axyloOptions } from "../adapters/axylo.mjs";
import { uplotOptions } from "../adapters/uplot.mjs";
import { chartJsConfig } from "../adapters/chartjs.mjs";
import { echartsOptions } from "../adapters/echarts.mjs";
import { prepare as nullPrepare } from "../adapters/null.mjs";

const box = { width: 720, height: 360 };
const f = fixture("line", 120, 3);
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
    options: { scales: { x: { type: "linear" } } },
  });
  const ec = echartsOptions(f, "default");
  expect(ec).toEqual({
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
class Document extends FakeDocument {
  createElement(tag) {
    return new Element(this, tag);
  }
  createElementNS(ns, tag) {
    return new Element(this, tag, ns);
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
  const api = lens === "default" ? shipped : { line, donut, candlestick, interactive, legend };
  const handle = prepare(api, data, lens, box, workload)(host);
  return { host, handle };
}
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

it("mounts both peer recipes with the driver's constructor signature and retains shipped updates", async () => {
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
        this.scales = { x: {} };
        this.resize(box.width, box.height);
        options.plugins[0].afterDraw(this);
        options.plugins[0].afterRender();
        if (config === "default")
          expect(this.options).toEqual({ scales: { x: { type: "linear" } } });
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
        getSeriesByIndex: () => ({
          getData: () => ({ count: () => 6, getItemGraphicEl: () => null }),
          getRawData: () => ({
            count: () => option.series[0].data.length,
            get: (_, i) => option.series[0].data[i][0],
          }),
        }),
        getComponent: () => ({ axis: { scale: { getExtent: () => range } } }),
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
