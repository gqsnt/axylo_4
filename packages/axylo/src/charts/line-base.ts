// Experimental feature-free line mount. It deliberately has no plugin or shell registry dependency.
import type { LineOptions, LinePoint } from "./line.js";
import type {
  Diagnostic,
  DiagnosticSink,
  KeyboardReading,
  MountOptions,
  ShellChartBase,
  ShellEvent,
} from "../shell/contracts.js";
import { attachDetachSentinel, createSkeleton, isSsrChild } from "../shell/dom.js";

import { openTable, TABLE_PAGE_SIZE, type OpenTable } from "../shell/table.js";
import { setAttr, updateSvg, svgNode } from "../shell/runtime.js";
import { clearSvg, color, nameOf, pageOf, report } from "./basic-core.js";
import {
  fitYAxis,
  formatNumber,
  linearTicks,
  lowerBound,
  project,
  fitTick,
  type FrameAxis,
  validDomain,
  niceDomain,
  xOrder,
  type Domain,
  type Plot,
} from "./cartesian-core.js";
import { isRegularX } from "../features/regular-x.js";

type BaseOptions = Pick<MountOptions<LineOptions>, "size" | "focusable" | "sink">;
type BaseChart = ShellChartBase<LineOptions, LinePoint>;

function padded(x: number): Domain {
  const pad = x - 1 < x + 1 ? 1 : Math.abs(x) / 10;
  return [Math.max(-Number.MAX_VALUE, x - pad), Math.min(Number.MAX_VALUE, x + pad)];
}

function prepare(options: LineOptions, sink: DiagnosticSink, locale: string) {
  const { x, series } = options.data;
  const n = x.length;
  let invalid = false;
  for (const field of ["xDomain", "yDomain"] as const) {
    if (options[field] && !validDomain(options[field])) {
      report(
        sink,
        { code: "AX199", severity: "error", field },
        __DEV__ ? "Expected an increasing finite domain." : "",
      );
      invalid = true;
    }
  }
  for (const [i, s] of series.entries()) {
    if (s.values.length !== n) {
      report(
        sink,
        { code: "AX100", severity: "error", field: `series[${i}].values`, count: s.values.length },
        __DEV__ ? "Series and x lengths differ." : "",
      );
      invalid = true;
    }
  }
  if (invalid) return null;
  const order = xOrder(x, sink);
  if (order === false) return null;
  const index = (rank: number) => order?.[rank] ?? rank;
  const xValue = isRegularX(x)
    ? (rank: number) => x.start + rank * x.step
    : (rank: number) => x[index(rank)]!;

  let min = Infinity,
    max = -Infinity,
    gaps = 0;
  for (const { values } of series) {
    for (let i = 0; i < n; i++) {
      const v = values[i]!;
      if (!Number.isFinite(v)) gaps++;
      else {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
  }
  if (gaps) {
    report(
      sink,
      { code: "AX103", severity: "warning", field: "series", count: gaps },
      __DEV__ ? "Non-finite values are drawn as gaps." : "",
    );
    if (options.strict) return null;
  }
  const first = xValue(0);
  const xDomain =
    options.xDomain ?? ((n > 1 ? [first, xValue(n - 1)] : n ? padded(first) : [-1, 1]) as Domain);
  const [lo, hi] = min <= max ? niceDomain(min, max, 5) : [0, 1];
  const yDomain: Domain = options.yDomain ?? [
    Number.isFinite(lo) ? lo : min,
    Number.isFinite(hi) ? hi : max,
  ];
  const names = series.map((s, i) => nameOf(s.name, i));
  const formatter = (axis: "x" | "y") => {
    const field = options[`${axis}Format`] ? `${axis}Format` : `${axis}Axis.format`;
    const fn = options[`${axis}Format`] ?? options[`${axis}Axis`]?.format;
    let warned = false;
    return (v: number) => {
      if (!Number.isFinite(v)) return "No data";
      if (fn) {
        try {
          return String(fn(v));
        } catch {
          if (!warned) {
            warned = true;
            report(
              sink,
              { code: "AX160", severity: "warning", field },
              __DEV__ ? "Formatter failed. Using the default number format." : "",
            );
          }
        }
      }
      return formatNumber(v, locale);
    };
  };
  return {
    options,
    xDomain,
    yDomain,
    n,
    names,
    index,
    xValue,
    formatX: formatter("x"),
    formatY: formatter("y"),
  };
}
type Model = NonNullable<ReturnType<typeof prepare>>;

// A bin holds four source ranks. A gap flushes the bin even if the next run is in the same pixel.
function pathFor(
  model: Model,
  values: ArrayLike<number>,
  plot: Plot,
  bucketScale: number,
  start: number,
  end: number,
) {
  const { index, xValue, xDomain, yDomain } = model;
  const coordX = (rank: number) => project(xValue(rank), xDomain, plot.left, plot.width);
  const y = (rank: number) => values[index(rank)]!;
  let min = Infinity,
    max = -Infinity;
  let path = "",
    move = true,
    column = 0,
    first = -1,
    low = -1,
    high = -1,
    last = -1;
  const emit = (rank: number) => {
    const value = coordX(rank);
    let px = Math.round(value * 10) / 10;
    // Rounding near a device-column boundary must not move its extrema into the next bin.
    if (bucketScale && Math.floor(px * bucketScale) !== column) px = value;
    const py =
      Math.round(project(y(rank), yDomain, plot.top + plot.height, -plot.height) * 10) / 10;
    path += (move ? "M" : "L") + px + "," + py;
    move = false;
  };
  const flush = (endRun: boolean) => {
    if (first < 0) return;
    const isolated = move && first === last && endRun;
    emit(first);
    const a = Math.min(low, high),
      b = Math.max(low, high);
    if (a !== first && a !== last) emit(a);
    if (b !== a && b !== first && b !== last) emit(b);
    if (last !== first) emit(last);
    if (isolated) path += "h0";
    first = -1;
  };
  for (let k = start; k < end; k++) {
    const v = y(k);
    if (!Number.isFinite(v)) {
      flush(true);
      move = true;
      continue;
    }
    const col = bucketScale ? Math.floor(coordX(k) * bucketScale) : k;
    // Keep boundary segments exact even when the off-screen neighbor shares a device pixel.
    if (col !== column || (bucketScale && (k === start + 1 || k === end - 1))) flush(false);
    if (first < 0) {
      first = low = high = k;
      min = max = v;
      column = col;
    } else {
      if (v < min) {
        min = v;
        low = k;
      }
      if (v > max) {
        max = v;
        high = k;
      }
    }
    last = k;
  }
  flush(true);
  return path;
}

let clipId = 0;
let hinted = false;

function child<K extends keyof SVGElementTagNameMap>(
  parent: Element,
  tag: K,
  i: number,
  cls?: string,
) {
  const prior = parent.children[i];
  if (
    prior &&
    (prior.localName ?? prior.tagName) === tag &&
    (!cls || prior.getAttribute("class") === cls)
  )
    return prior;
  const node = svgNode(parent.ownerDocument, tag, cls ? { class: cls } : {});
  parent.insertBefore(node, prior ?? null);
  return node;
}

function trim(parent: Element, count: number) {
  while (parent.children.length > count) parent.children[parent.children.length - 1]!.remove();
}

function frame(svg: SVGSVGElement, plot: Plot, model: Model, x: FrameAxis, y: FrameAxis) {
  const { left, top, width, height } = plot;
  const defs = child(svg, "defs", 0),
    clip = child(defs, "clipPath", 0);
  const id = clip.getAttribute("id") ?? `axylo-base-clip-${++clipId}`;
  setAttr(clip, "id", id);
  updateSvg(child(clip, "rect", 0), { x: left, y: top, width, height });
  const grid = child(svg, "g", 1, "axylo-grid");
  const xg = child(svg, "g", 2, "axylo-axis axylo-x"),
    yg = child(svg, "g", 3, "axylo-axis axylo-y");
  let gridPath = "";
  const axis = (group: Element, ticks: FrameAxis, domain: Domain, vertical: boolean) => {
    let count = 0,
      right = -Infinity;
    for (let i = 0; i < ticks.ticks.length; i++) {
      const t = ticks.ticks[i]!;
      if (!(t >= domain[0] && t <= domain[1])) continue;
      const label = fitTick(
        ticks.labels?.[i] ?? ticks.format(t),
        vertical ? left - (ticks.label ? 26 : 12) : left + width + 10,
      );
      let pos = project(t, domain, vertical ? top + height : left, vertical ? -height : width);
      if (vertical) gridPath += `M${left},${pos}h${width}`;
      else {
        const half = label.length * 3.5;
        pos = Math.max(half, Math.min(pos, left + width + 10 - half));
        if (pos - half < right) continue;
        right = pos + half + 6;
      }
      updateSvg(
        child(group, "text", count++),
        {
          x: vertical ? left - 6 : pos,
          y: vertical ? pos + 4 : top + height + 16,
          "text-anchor": vertical ? "end" : "middle",
          class: null,
          transform: null,
        },
        label,
      );
    }
    if (ticks.label) {
      const cy = top + height / 2;
      updateSvg(
        child(group, "text", count++),
        {
          class: "axylo-axis-title",
          x: vertical ? 12 : left + width / 2,
          y: vertical ? cy : top + height + 25,
          "text-anchor": "middle",
          transform: vertical ? `rotate(-90 12 ${cy})` : null,
        },
        ticks.label,
      );
    }
    trim(group, count);
  };
  axis(xg, x, model.xDomain, false);
  axis(yg, y, model.yDomain, true);
  updateSvg(child(grid, "path", 0), {
    d: gridPath,
    stroke: "var(--axylo-grid, var(--axylo-default-grid, #8884))",
    fill: "none",
  });
  const group = child(svg, "g", 4, "axylo-series");
  setAttr(group, "clip-path", `url(#${id})`);
  return group;
}

function draw(
  svg: SVGSVGElement,
  model: Model,
  width: number,
  height: number,
  dpr: number,
  sink: DiagnosticSink,
) {
  const plot: Plot = { left: 48, top: 12, width: width - 60, height: height - 40 };
  if (!(plot.width > 1 && plot.height > 1 && Number.isFinite(width + height))) {
    clearSvg(svg);
    return null;
  }
  const { options, xValue, xDomain, yDomain, n } = model;
  const y = fitYAxis(plot, width, {
    ticks: linearTicks(...yDomain, Math.max(2, Math.floor(plot.height / 40))),
    format: model.formatY,
    label: options.yAxis?.label,
  });
  const count = Math.max(2, Math.floor(plot.width / 80));
  let ticks;
  try {
    ticks = options.xAxis?.ticks?.(...xDomain, count);
  } catch {
    report(
      sink,
      { code: "AX199", severity: "warning", field: "xAxis.ticks" },
      __DEV__ ? "Tick callback failed. Using linear ticks." : "",
    );
  }
  const x = {
    ticks: ticks ?? linearTicks(...xDomain, count),
    format: model.formatX,
    label: options.xAxis?.label,
  };
  setAttr(svg, "viewBox", `0 0 ${width} ${height}`);
  const marks = frame(svg, plot, model, x, y);
  const lo = lowerBound(n, xDomain[0], xValue),
    hi = lowerBound(n, xDomain[1], xValue, true, lo);
  const start = lo > 0 && lo < n ? lo - 1 : lo,
    end = hi > 0 && hi < n ? hi + 1 : hi;
  const bucketScale = end - start > 2 * plot.width * dpr ? dpr : 0;
  const dense = bucketScale > 0 && hi - lo >= 2000;
  setAttr(marks, "stroke-linecap", "round");
  options.data.series.forEach((s, i) => {
    let path = marks.children[i];
    if (!path) {
      path = svgNode(svg.ownerDocument, "path", {
        class: "axylo-line",
        "data-series": i,
        fill: "none",
      });
      marks.appendChild(path);
    }
    updateSvg(path, {
      d: pathFor(model, s.values, plot, bucketScale, start, end),
      stroke: s.color ?? color(i),
      "stroke-width": dense && !s.dash ? (dpr < 2 ? Math.floor(100 / dpr) / 100 : 1) : 2,
      "stroke-dasharray": s.dash || null,
      "stroke-linejoin": dense ? "bevel" : "round",
      "data-axylo-dense": dense ? "" : null,
    });
  });
  trim(marks, options.data.series.length);
  return plot;
}

function pointAt(model: Model, index: number): LinePoint | null {
  const { n, names } = model;
  if (!Number.isInteger(index) || index < 0 || index >= n * names.length) return null;
  const seriesIndex = Math.floor(index / n),
    rank = index % n,
    pointIndex = model.index(rank);
  const x = model.xValue(rank),
    y = model.options.data.series[seriesIndex]!.values[pointIndex]!;
  const seriesName = names[seriesIndex]!;
  return { seriesIndex, seriesName, pointIndex, x, y };
}

function read(model: Model, index: number): KeyboardReading<LinePoint> | null {
  const point = pointAt(model, index);
  return (
    point && {
      index,
      point,
      text: `${point.seriesName}, ${model.formatX(point.x)}: ${model.formatY(point.y)}`,
    }
  );
}

function description(model: Model) {
  const range = ([a, b]: Domain) => `${formatNumber(a)} to ${formatNumber(b)}`;
  return `${model.options.label ?? "Line chart"}: ${model.names.length} series, ${model.n} points each, x from ${range(model.xDomain)}, y from ${range(model.yDomain)}.`;
}

export function line(element: HTMLElement, options: LineOptions, extra?: BaseOptions): BaseChart {
  let doc = element.ownerDocument;
  let upstream = extra?.sink;
  const listeners = new Map<ShellEvent, Set<(v: unknown) => void>>();
  const emit = (event: ShellEvent, value: unknown) => {
    for (const fn of [...(listeners.get(event) ?? [])]) fn(value);
  };
  const diagnostics: Diagnostic[] = [];
  const sink: DiagnosticSink = {
    report(d) {
      if (diagnostics.length === 128) diagnostics.shift();
      diagnostics.push(d);
      upstream?.report(d);
      emit("diagnostic", d);
    },
  };
  // Reject unsupported adapters before taking ownership of the host.
  for (const field of ["features", "theme"] as const) {
    if ((extra as MountOptions<LineOptions, readonly unknown[]> | undefined)?.[field]) {
      sink.report({ code: "AX199", severity: "error", field });
      throw new Error(`axylo/line-base: unsupported ${field}`);
    }
  }
  const create = (o: LineOptions) => prepare(o, sink, doc.documentElement.lang || "en");
  let model = create(options);
  if (!model) throw new Error("axylo/shell: options rejected");
  const label = () => model!.options.label?.trim() || "line";
  const focusable = extra?.focusable !== false;
  let { figure, summary, live, stage, svg } = createSkeleton(
    doc,
    label(),
    description(model),
    focusable,
  );
  let frameId: number | ReturnType<typeof setTimeout> | null = null;
  let scheduled = false;
  let observer: ResizeObserver | undefined;
  let stopDetach: (() => void) | undefined;
  let fixedWidth = extra?.size?.width,
    fixedHeight = extra?.size?.height;
  const connected = element.isConnected;
  let width = 0,
    height = 0,
    plot: Plot | null = null,
    pendingSize = true;
  let ring: SVGElement | null = null,
    table: OpenTable | null = null;
  let focusIndex = -1,
    painted = false,
    pendingData = true;
  let lastReading: KeyboardReading<LinePoint> | null = null;
  let resolve!: () => void, reject!: (e: unknown) => void;
  const ready = new Promise<void>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  ready.catch(() => {});

  const focusRing = () => {
    const p = model && plot && pointAt(model, focusIndex);
    if (!p || !Number.isFinite(p.y)) {
      ring?.remove();
      return;
    }
    ring ??= svgNode(doc, "circle", {
      r: 5,
      "pointer-events": "none",
      "data-axylo-transient": 1,
      fill: "none",
      "stroke-width": 2,
      stroke: "var(--axylo-focus, var(--axylo-default-focus, #1f5fcc))",
    });
    if (ring.parentNode !== svg) svg.appendChild(ring);
    updateSvg(ring, {
      cx: project(p.x, model!.xDomain, plot!.left, plot!.width),
      cy: project(p.y, model!.yDomain, plot!.top + plot!.height, -plot!.height),
    });
  };
  function showTable(page = 0) {
    if (!model) return;
    const m = model;
    const data = pageOf(["X", ...m.names], m.n, page, TABLE_PAGE_SIZE, (rank) => [
      m.formatX(m.xValue(rank)),
      ...m.options.data.series.map((s) => m.formatY(s.values[m.index(rank)]!)),
    ]);
    if (model !== m) return;
    table = openTable(stage, "line data", data, showTable, chart.closeTable, table);
  }
  function paint() {
    scheduled = false;
    frameId = null;
    if (!model) return;
    if (pendingSize) {
      const w = fixedWidth === undefined || fixedHeight === undefined ? stage.clientWidth : 0;
      const h = w && stage.clientHeight;
      width = fixedWidth ?? (h ? w : element.clientWidth);
      height = fixedHeight ?? (h || element.clientHeight);
    }
    if (connected && !element.isConnected) {
      chart.destroy();
      return;
    }
    if (
      __DEV__ &&
      !painted &&
      !hinted &&
      !doc.defaultView
        ?.getComputedStyle?.(doc.documentElement)
        .getPropertyValue("--axylo-stylesheet")
        .trim()
    ) {
      hinted = true;
      sink.report({ code: "AX199", severity: "hint", message: "Import 'axylo/base.css'." });
      if (!model) return;
    }
    const m = model,
      refresh = pendingData;
    pendingSize = pendingData = false;
    plot = draw(svg, m, width, height, Math.max(1, doc.defaultView?.devicePixelRatio || 1), sink);
    if (!model) return;
    focusRing();
    if (refresh) {
      setAttr(figure, "aria-label", label());
      setAttr(svg, "aria-label", label());
      summary.textContent = description(m);
      if (table) showTable(table.page);
    }
    if (!painted) {
      for (const child of [...element.children]) if (isSsrChild(child)) child.remove();
      element.append(figure);
    }
    emit("render", null);
    if (model && !painted) {
      painted = true;
      resolve();
    }
  }
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    if (painted) {
      frameId = doc.defaultView?.requestAnimationFrame?.(paint) ?? setTimeout(paint, 16);
    } else
      queueMicrotask(() => {
        try {
          paint();
        } catch (error) {
          reject(error);
          chart.destroy();
        }
      });
  };
  const resized = () => {
    if (model) {
      pendingSize = true;
      schedule();
      emit("resize", null);
    }
  };
  const observe = () => {
    if (fixedWidth !== undefined && fixedHeight !== undefined) {
      observer?.disconnect();
      observer = undefined;
    } else if (!observer && doc.defaultView?.ResizeObserver) {
      observer = new doc.defaultView.ResizeObserver(resized);
      observer.observe(element);
      observer.observe(stage);
    }
  };
  const move = (at: number) => {
    focusIndex = at;
    const reading = read(model!, at);
    if (!model) return null;
    live.textContent = reading?.text ?? "";
    focusRing();
    emit("focus", reading);
    return reading;
  };
  const pointer = () => svg.focus();
  const key = (event: KeyboardEvent) => {
    if (!model) return;
    const { n, names } = model,
      k = event.key,
      cur = Math.max(0, focusIndex);
    if (event.shiftKey && (k === "ArrowLeft" || k === "ArrowRight")) return;
    let rank = cur % n,
      series = Math.floor(cur / n);
    const page = Math.max(1, Math.floor(n / 10));
    switch (k) {
      case "ArrowRight":
        rank += focusIndex < 0 ? 0 : 1;
        break;
      case "ArrowLeft":
        rank--;
        break;
      case "ArrowDown":
        series++;
        break;
      case "ArrowUp":
        series--;
        break;
      case "Home":
        rank = 0;
        break;
      case "End":
        rank = n - 1;
        break;
      case "PageDown":
        rank += page;
        break;
      case "PageUp":
        rank -= page;
        break;
      case "Enter":
      case " ":
      case "Escape":
        break;
      default:
        return;
    }
    event.preventDefault();
    const at =
      n && names.length
        ? Math.min(names.length - 1, Math.max(0, series)) * n + Math.min(n - 1, Math.max(0, rank))
        : -1;
    const reading = at !== focusIndex ? move(at) : read(model, at);
    if (reading && (k === "Enter" || k === " ")) emit("select", reading);
  };

  const chart: BaseChart = {
    ready,
    openTable: showTable,
    closeTable() {
      table?.close(svg);
      table = null;
    },
    focus(i) {
      if (model) {
        svg.focus();
        if (model && i !== undefined) move(i);
      }
    },
    readout: () => (model ? (lastReading = read(model, focusIndex)) : lastReading),
    diagnostics: () => diagnostics.slice(),
    on(event, listener) {
      if (!model) return () => {};
      let set = listeners.get(event);
      if (!set) listeners.set(event, (set = new Set()));
      set.add(listener);
      return () => {
        set.delete(listener);
      };
    },
    update(next) {
      if (!model) return;
      const prepared = create(next);
      if (!model || !prepared) return;
      model = prepared;
      pendingData = true;
      schedule();
    },
    resize(w, h) {
      if (model) {
        fixedWidth = w;
        fixedHeight = h;
        observe();
        resized();
      }
    },
    destroy() {
      if (!model) return;
      model = null;
      if (frameId !== null) {
        if (doc.defaultView?.requestAnimationFrame)
          doc.defaultView.cancelAnimationFrame?.(frameId as number);
        else clearTimeout(frameId);
        frameId = null;
      }
      observer?.disconnect();
      observer = undefined;
      stopDetach?.();
      if (focusable) {
        svg.removeEventListener("keydown", key);
        svg.removeEventListener("pointerdown", pointer);
      }
      table?.close();
      figure.remove();
      for (const set of listeners.values()) set.clear();
      listeners.clear();
      if (!painted) reject(new Error("axylo/shell: destroyed before ready"));
      table = plot = ring = null;
      upstream = stopDetach = undefined;
      // A caller may retain the destroyed handle and its methods.
      svg = figure = live = stage = summary = doc = element = undefined as never;
    },
  };
  try {
    if (focusable) {
      svg.addEventListener("keydown", key);
      svg.addEventListener("pointerdown", pointer);
    }
    observe();
    stopDetach = attachDetachSentinel(doc, figure, chart.destroy);
    const Observer = doc.defaultView?.MutationObserver;
    if (!stopDetach && Observer) {
      let seen = connected;
      const watch = new Observer((records) => {
        if (!model) return;
        if (element.isConnected && (!painted || figure.isConnected)) seen = true;
        else if (seen || records.some((r) => Array.from(r.removedNodes).includes(figure)))
          chart.destroy();
      });
      stopDetach = () => watch.disconnect();
      watch.observe(doc, { subtree: true, childList: true });
      for (
        let root = element.getRootNode();
        "host" in root;
        root = (root as ShadowRoot).host.getRootNode()
      )
        watch.observe(root, { subtree: true, childList: true });
    }
    schedule();
  } catch (error) {
    chart.destroy();
    throw error;
  }
  return chart;
}
