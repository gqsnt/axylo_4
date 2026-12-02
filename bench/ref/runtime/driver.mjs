import { fixtures, perturb } from "../spec/v2/fixtures.mjs";
import { frame, timeMount } from "../measure/wall.mjs";

let cfg,
  adapter,
  product,
  hosts = [],
  boxes = [],
  constructors = [],
  handles = [],
  inputs = [],
  observer;
let hover,
  sequence,
  resized = new Set();
const main = () => document.querySelector("main");

export async function load(config) {
  cfg = config;
  const name = cfg.arm.startsWith("echarts-") ? "echarts" : cfg.arm;
  [adapter, product] = await Promise.all([
    import("../adapters/" + name + ".mjs"),
    import(cfg.files.js),
  ]);
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = cfg.files.css;
  await new Promise((ok, fail) => {
    css.onload = ok;
    css.onerror = () => fail(new Error("Cannot load chart CSS"));
    document.head.append(css);
  });
  await document.fonts.ready;
}
export async function prepare(alternate = false) {
  if (handles.length || hosts.length) throw new Error("Unreleased prior fixture");
  const w = cfg.workload,
    multi = w.charts.length > 1,
    cols = multi ? 4 : 1;
  const grid = main(),
    width = multi ? 1400 : 720,
    height = multi ? 200 : 360;
  Object.assign(grid.style, {
    width: width + "px",
    gridTemplateColumns: "repeat(" + cols + ", minmax(0,1fr))",
    gridAutoRows: height + "px",
  });
  inputs = fixtures(w, cfg.seed);
  if (alternate) inputs.forEach(perturb);
  hosts = w.charts.map(() => grid.appendChild(document.createElement("section")));
  boxes = hosts.map((host) => {
    const r = host.getBoundingClientRect();
    if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight)
      throw new Error("Chart is outside viewport");
    return { width: r.width, height: r.height };
  });
  constructors = inputs.map((fix, i) =>
    adapter.prepare(product, fix, cfg.tier, boxes[i], w, cfg.arm),
  );
  await document.fonts.ready;
  await frame();
}

export async function mount(tag) {
  if (tag) performance.mark(tag + ":start");
  try {
    const metrics = await timeMount(() => {
      for (let i = 0; i < hosts.length; i++) handles.push(constructors[i](hosts[i]));
    }, handles);
    if (tag) performance.mark(tag + ":end");
    for (const h of handles) h.check?.();
    if (cfg.workload.operation === "resize") {
      resized.clear();
      observer = new ResizeObserver((entries) => {
        for (const e of entries) {
          const i = hosts.indexOf(e.target),
            { width, height } = e.contentRect;
          if (boxes[i].width === width && boxes[i].height === height) continue;
          boxes[i] = { width, height };
          handles[i].resize(width, height);
          resized.add(i);
        }
      });
      for (const h of hosts) observer.observe(h);
    }
    return metrics;
  } catch (e) {
    throw new Error("Mount: " + e.message, { cause: e });
  }
}
export async function firstWitness() {
  const flags = await Promise.all(handles.map((h) => h.signal.first));
  await frame();
  return flags.every(Boolean);
}
export function geometry() {
  return hosts.map((host, i) => {
    const rect = host.getBoundingClientRect(),
      plot = handles[i]?.bounds?.() ?? rect;
    return {
      x: Math.max(rect.left, plot.left),
      y: Math.max(rect.top, plot.top),
      right: Math.min(rect.right, plot.left + plot.width),
      bottom: Math.min(rect.bottom, plot.top + plot.height),
    };
  });
}
export function inventory() {
  const canvases = hosts.flatMap((h) =>
    [...h.querySelectorAll("canvas")].map((c) => {
      const r = c.getBoundingClientRect();
      return { width: c.width, height: c.height, cssWidth: r.width, cssHeight: r.height };
    }),
  );
  if (
    devicePixelRatio === 2 &&
    canvases.some(
      (c) =>
        Math.abs(c.width - 2 * c.cssWidth) > 0.00001 ||
        Math.abs(c.height - 2 * c.cssHeight) > 0.00001,
    )
  )
    throw new Error("Chart canvas backing dimensions do not match DPR 2 CSS geometry");
  return {
    canvases,
    canvasBackingBytes: canvases.reduce((s, c) => s + 4 * c.width * c.height, 0),
    domNodes: hosts.reduce((n, h) => n + h.querySelectorAll("*").length, 0),
    content: handles.map((h) => h.content?.() ?? null),
    drawn: handles.map((h) => h.drawn?.() ?? null),
    renderCounts: handles.map((h) => h.renderCount?.() ?? null),
  };
}
export function release() {
  observer?.disconnect();
  observer = undefined;
  resized.clear();
  hover = undefined;
  for (const h of handles) h.destroy();
  main().replaceChildren();
  handles = [];
  hosts = [];
  inputs = [];
  constructors = [];
  boxes = [];
  sequence = undefined;
  performance.clearMarks();
  performance.clearMeasures();
}

export function startOperations(tag) {
  sequence = {
    submitted: [],
    committed: [],
    coalesced: [],
    missed: [],
    latencies: [],
    states: [],
    tag,
  };
  if (tag) performance.mark(tag + ":start");
}
export function endOperations() {
  if (sequence.tag) performance.mark(sequence.tag + ":end");
  return sequence;
}
function commit(id, start, end) {
  sequence.committed.push(id);
  sequence.latencies.push(end - start);
}
export function hoverPoints() {
  const b = geometry()[0],
    n = cfg.workload.steps;
  return Array.from({ length: n }, (_, i) => ({
    x: b.x + (b.right - b.x) * (0.08 + (0.84 * i) / (n - 1)),
    y: b.y + (b.bottom - b.y) * (0.52 + 0.06 * Math.sin(i)),
  }));
}
export function armHover(id, point) {
  const grid = main();
  sequence.submitted.push(id);
  hover = new Promise((ok, fail) => {
    grid.addEventListener(
      "pointermove",
      async (e) => {
        if (
          !e.isTrusted ||
          !hosts[0].contains(e.target) ||
          Math.abs(e.clientX - point.x) > 1 ||
          Math.abs(e.clientY - point.y) > 1
        ) {
          fail(new Error("Trusted hover did not reach expected chart position"));
          return;
        }
        const start = performance.now();
        // Chart.js schedules its event handler later in this dispatch.
        // Yield until dispatch has reached the library's bubbling handlers.
        await new Promise((resolve) => setTimeout(resolve, 0));
        const end = await frame();
        commit(id, start, end);
        const state = handles[0].hoverState();
        sequence.states.push(state);
        if (
          cfg.tier === "polished" &&
          (state == null || (Array.isArray(state) && state.length === 0))
        ) {
          fail(new Error("Missing polished hover response at " + id));
          return;
        }
        ok();
      },
      { once: true, capture: true },
    );
  });
}
export const takeHover = () => hover;
export const hoverWitness = () => handles[0]?.hoverWitness?.() ?? null;

export async function updates() {
  const w = cfg.workload,
    h = handles[0],
    count = inputs[0].count,
    grid = main();
  if (w.operation === "stream") return stream(h, w.steps, count);
  for (let id = 1; id <= w.steps; id++) {
    const before = h.signature?.(),
      revision = h.signal.revision;
    const min = Math.round(count * (0.05 + (0.3 * id) / w.steps)),
      max = count - 1 - min;
    const width = 1400 - Math.round(500 * (1 - Math.abs((2 * id) / w.steps - 1)));
    sequence.submitted.push(id);
    const start = performance.now();
    if (w.operation === "zoom") h.zoom(min, max);
    else if (w.operation === "resize") {
      resized.clear();
      grid.style.width = width + "px";
    } else throw new Error("Unknown operation");
    let end = await frame();
    // RO fires after rAF. Dimensions must be acknowledged by every chart.
    if (w.operation === "resize") {
      while (resized.size !== hosts.length) end = await frame();
      end = await frame();
      handles.forEach((chart, i) => {
        const actual = chart.dimensions(),
          expected = boxes[i];
        if (Math.abs(actual[0] - expected.width) > 1 || Math.abs(actual[1] - expected.height) > 1)
          throw new Error("Chart did not commit requested resize at " + id + " (" + actual + ")");
      });
    } else {
      if (h.signal.revision === revision && (!h.signature || h.signature() === before))
        end = await frame();
      if (h.signal.revision === revision && !h.signature)
        throw new Error("Missing draw at operation " + id);
      if (h.signature && (!h.signature() || h.signature() === before))
        throw new Error("Unchanged committed path at " + id);
      if (w.operation === "zoom" && h.domain && !matches(h.domain(), [min, max]))
        throw new Error("Incorrect zoom domain at " + id);
    }
    h.check?.();
    commit(id, start, end);
  }
  function matches(actual, expected) {
    return (
      actual.length === expected.length && actual.every((v, i) => Math.abs(v - expected[i]) < 0.01)
    );
  }
}
export function envelope() {
  const f = inputs[0];
  if (cfg.arm === "null" || f?.kind !== "line" || f.count < 100000 || handles.length !== 1)
    return null;
  const p = handles[0].projection?.();
  if (!p?.color) return null;
  const probe = document.createElement("span");
  probe.style.color = p.color;
  document.body.append(probe);
  const rgb = getComputedStyle(probe)
    .color.match(/[\d.]+/g)
    ?.slice(0, 3)
    .map(Number);
  probe.remove();
  if (rgb?.length !== 3) return null;
  const region = geometry()[0],
    columns = new Map();
  // Every dense line workload uses linear numeric axes. Evaluate the affine map
  // twice instead of running a DOM or library query per input row.
  const x0 = p.x(0),
    dx = (p.x(f.count - 1) - x0) / (f.count - 1),
    y0 = p.y(0),
    dy = p.y(1) - y0;
  if (![x0, dx, y0, dy].every(Number.isFinite) || !(dx > 0) || dy === 0) return null;
  for (let i = 0; i < f.count; i++) {
    const x = Math.floor(x0 + dx * f.x[i]),
      y = y0 + dy * f.ys[0][i];
    if (x < region.x || x + 1 > region.right) continue;
    const c = columns.get(x);
    if (c) {
      c[1] = Math.min(c[1], y);
      c[2] = Math.max(c[2], y);
    } else columns.set(x, [x, y, y]);
  }
  return { columns: [...columns.values()], color: rgb, region };
}

// Submission follows an independent 60 Hz clock. A slow renderer may coalesce
// several submitted windows before one committed frame; keep their sequence IDs.
async function stream(h, steps, count) {
  const epoch = performance.now(),
    period = 1000 / 60;
  let next = 1,
    pending = [],
    scheduled = false,
    stopped = false,
    timer,
    raf;
  return new Promise((ok, fail) => {
    function abort(e) {
      stopped = true;
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      fail(e);
    }
    function inspect() {
      if (stopped) return;
      try {
        const end = performance.now(),
          latest = pending.at(-1),
          [length, last] = h.window();
        if (length !== count) throw new Error("Streaming window length changed");
        // A deferred draw can still be queued after this callback.
        if (
          last !== count + latest.id - 1 ||
          (h.signal.revision === latest.revision &&
            (!h.signature || h.signature() === latest.before))
        ) {
          raf = requestAnimationFrame(inspect);
          return;
        }
        h.check?.();
        sequence.coalesced.push(...pending.slice(0, -1).map((p) => p.id));
        commit(latest.id, latest.start, end);
        scheduled = false;
        pending = [];
        if (next > steps) ok();
      } catch (e) {
        abort(e);
      }
    }
    function submit() {
      if (stopped) return;
      try {
        const id = next++,
          before = h.signature?.(),
          revision = h.signal.revision,
          start = performance.now();
        if (start - epoch - (id - 1) * period >= period) sequence.missed.push(id);
        sequence.submitted.push(id);
        h.append(id);
        pending.push({ id, start, before, revision });
        if (!scheduled) {
          scheduled = true;
          raf = requestAnimationFrame(inspect);
        }
        if (next <= steps)
          timer = setTimeout(submit, Math.max(0, epoch + (next - 1) * period - performance.now()));
      } catch (e) {
        abort(e);
      }
    }
    submit();
  });
}
