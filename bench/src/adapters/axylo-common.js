// Axylo, default options, from a script-tag build loaded as a classic script (the file users would load).
//
// Adapter parameters (runner: --baseline axylo:renderer=svg,build=dev; or the fixed axylo-canvas / axylo-svg):
//   renderer  'canvas' | 'svg'             passed to Axylo as its internal `__renderer` option (which exists for the
//                                           renderer comparison only). The fixed adapters axylo-canvas and axylo-svg
//                                           pass it on older artifacts. SVG-only builds don't accept the switch.
//                                           The generic `axylo` adapter measures the public default, which is what
//                                           the budgets P1-P8 are about; the renderer it got is read back and recorded.
//   build     'prod' (default) | 'dev'     prod = axylo/axylo.iife.min.js (__DEV__ = false); dev = axylo.iife.js
//                                           (__DEV__ = true), used only to attribute profiles. Both are compiled by
//                                           bench/build.mjs into the session's sealed artifact.
//
// The chart is created from typed columns as the spec's Data type allows: x as epoch milliseconds declared
// `type: 'time'` in UTC, one wide y column per series. Every other option is Axylo's default (accessibility layer
// on, tooltip on), except `compact: true` in the compact workload (spec 3.7) and `scatter()` in the scatter workload.
//
// Readiness and readback come from Axylo's benchmark hook (plan 04, 3.1). The production build exposes it only when
// `globalThis.__AXYLO_BENCH__` is true when the chart is created; load() sets it before the script runs.
//   chart.__bench.ready()     resolves after the animation frame that drew the latest accepted revision
//   chart.__bench.describe()  the committed view and frame: { xDomain, yDomain, series: [{ points, oldestX,
//                             newestX, missing }] } (points = slots the series holds, missing = slots that are
//                             not a finite value)
// If the hook is absent the adapter reports "not admitted" rather than guessing readiness.
//
// What the adapter adds, read from the committed chart's DOM after the measured window:
//   renderer   which mark elements exist: .axylo-canvas canvases or svg.axylo-svg. The admission check compares it
//              with the renderer that was asked for.
//   drawn      Axylo exposes no readback of which source points it drew, so in the untimed 'geometry' probe run the
//              page records the strokes: for SVG the path data of the marks, for Canvas the moveTo/lineTo calls on
//              the scene canvas; the plot rectangle is the clip rectangle the renderer uses. Timed runs report
//              'not-captured'.
// Streaming uses chart.append(rows, { keep: window }), the spec's API for a moving window.

import { kindAvailability } from '../multichart.js';
import { groupedDonut, histogramCounts, MIXED_DASHBOARD } from '../fixtures.js';

const NO_HOOK = 'this Axylo build has no benchmark hook (chart.__bench); use a development build or set __AXYLO_BENCH__';
// prod = the instrumented production build (shipped recipe with __BENCH__ true: the hook exists); release = the
// shipped bytes exactly (no hook: sanity runs only, see `sanity` below); dev = the development build.
const FILES = { prod: './axylo/axylo.bench.iife.min.js', release: './axylo/axylo.iife.min.js', dev: './axylo/axylo.iife.js' };
const BUILD_LABEL = { prod: 'instrumented production build (axylo.bench.iife.min.js)', release: 'RELEASE build, shipped bytes (axylo.iife.min.js), no hook', dev: 'DEVELOPMENT build (axylo.iife.js)' };

// The artifact stylesheet, awaited before any timed work: vNext charts rely on it for layout and hiding.
function loadStylesheet(href) {
  return new Promise(res => {
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = href;
    l.onload = () => res(null);
    l.onerror = () => res(`could not load ${href}`);
    document.head.appendChild(l);
  });
}

function loadScript(src) {
  return new Promise(res => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => res(null);
    s.onerror = () => res(`could not load ${src}`);
    document.head.appendChild(s);
  });
}

/**
 * Which mark renderer the committed chart in `el` uses: from the elements that exist, and from the library's own
 * report (`__bench.describe().renderer`) when given. If the two disagree the kind is 'inconsistent'.
 */
export function rendererIn(el, reported = null) {
  const canvases = el.querySelectorAll('.axylo-canvas canvas').length;
  const svgs = el.querySelectorAll('svg.axylo-svg').length;
  const dom = canvases && !svgs ? 'canvas' : svgs && !canvases ? 'svg' : canvases || svgs ? 'mixed' : 'none';
  const kind = reported == null ? dom : reported === dom ? dom : 'inconsistent';
  return { kind, canvases, svgs, ...(reported != null ? { reported, dom } : {}) };
}

/** Kept indexes and run starts (offsets into kept) -> index paths of contiguous ranges (admission kind 'indices'). */
export function keptPaths(kept, breaks) {
  const starts = [0, ...breaks, kept.length];
  const paths = [];
  for (let r = 0; r + 1 < starts.length; r++) {
    const path = [];
    let s = -1, e = -1;
    for (let k = starts[r]; k < starts[r + 1]; k++) {
      const i = kept[k];
      if (s >= 0 && i === e + 1) e = i;
      else if (s >= 0 && i === e) continue;
      else { if (s >= 0) path.push(s, e); s = e = i; }
    }
    if (s >= 0) path.push(s, e);
    if (path.length) paths.push(path);
  }
  return paths;
}

/** "M1 2L3 4L5 6M7 8L9 10" -> [[1, 2, 3, 4, 5, 6], [7, 8, 9, 10]]; null when the data has other commands (arcs, curves, close). */
export function parsePolylines(d) {
  if (!d || /[^ML0-9.,\s+\-e]/.test(d)) return null;
  const out = [];
  let cur = null;
  const re = /([ML])\s*(-?[\d.]+(?:e[-+]?\d+)?)[\s,]+(-?[\d.]+(?:e[-+]?\d+)?)/g;
  let m;
  while ((m = re.exec(d))) {
    if (m[1] === 'M' || !cur) { cur = []; out.push(cur); }
    cur.push(Number(m[2]), Number(m[3]));
  }
  return out;
}

const vertexCount = polylines => polylines.reduce((s, p) => s + p.length / 2, 0);

const clipRectOf = (svg, node) => {
  for (let n = node; n && n !== svg; n = n.parentNode) {
    const clip = /url\(["']?#([^"')]+)/.exec(n.getAttribute?.('clip-path') ?? '');
    if (!clip) continue;
    const rect = svg.querySelector(`[id="${clip[1]}"] rect`);
    if (rect) return { x: +rect.getAttribute('x'), y: +rect.getAttribute('y'), width: +rect.getAttribute('width'), height: +rect.getAttribute('height') };
  }
  return null;
};

/**
 * Scatter marker centres and the plot rectangle (probe runs): SVG circle paths, or Canvas arc() calls.
 * Sparse circles start with an absolute arc (`A`); dense circles use relative arcs (`a`). Both start at (x + r, y).
 */
export function circleCenters(d) {
  const out = [];
  const re = /M\s*(-?[\d.]+(?:e[-+]?\d+)?)[\s,]+(-?[\d.]+(?:e[-+]?\d+)?)\s*[Aa]\s*(-?[\d.]+)/g;
  let m;
  while ((m = re.exec(d))) out.push(Number(m[1]) - Number(m[3]), Number(m[2]));
  return out;
}
// The scene may cull a dense circle whose radius-three disk other drawn disks already paint over (scene/lines.ts).
// A reduced count is only admissible with proved geometry: every circle path is one real spelling with radius 3.
const NUM = '(-?\\d+(?:\\.\\d+)?)';
const SPARSE = new RegExp(`^M${NUM} ${NUM}A${NUM} ${NUM} 0 1 1 ${NUM} ${NUM}A${NUM} ${NUM} 0 1 1 ${NUM} ${NUM}Z?$`);
const DENSE = new RegExp(`^M${NUM} ${NUM}a${NUM} ${NUM} 0 11${NUM} 0a${NUM} ${NUM} 0 11${NUM} 0$`);
/** The circles' spelling (100: absolute hundredths, 10: relative tenths) when every circle has radius 3, else null. */
export function circleSpelling(d) {
  const circles = d.split(/(?=M)/).filter(Boolean);
  let spelling = null;
  for (const c of circles) {
    const dense = DENSE.exec(c.trim()), sparse = dense ? null : SPARSE.exec(c.trim());
    const m = dense ?? sparse;
    if (!m) return null;
    const v = m.slice(1).map(Number);
    if (!v.every(Number.isFinite)) return null;
    const ok = dense ? v[2] === 3 && v[3] === 3 && v[4] === -6 && v[5] === 3 && v[6] === 3 && v[7] === 6
      : v[2] === 3 && v[3] === 3 && v[6] === 3 && v[7] === 3 && Math.abs(v[4] - (v[0] - 6)) < 1e-9 && v[5] === v[1] && v[8] === v[0] && v[9] === v[1];
    const s = dense ? 10 : 100;
    if (!ok || (spelling !== null && spelling !== s)) return null;
    spelling = s;
  }
  return spelling;
}
function scatterPoints(el, capture) {
  const svg = el.querySelector('svg.axylo-svg');
  if (svg) {
    const centers = [];
    let plot = null, precision, proved = true;
    for (const p of svg.querySelectorAll('.axylo-scene path')) {
      const d = p.getAttribute('d') ?? '';
      if (!/[Aa]/.test(d)) continue;
      const spelling = circleSpelling(d);
      if (spelling === null || (precision !== undefined && precision !== spelling)) proved = false;
      precision ??= spelling;
      for (const coordinate of circleCenters(d)) centers.push(coordinate);
      plot ??= clipRectOf(svg, p);
    }
    return proved && precision ? { plot, centers, cover: { radius: 3, precision } } : { plot, centers };
  }
  // The Canvas capture cannot prove the arc radius it saw, so it keeps the exact count check.
  const scene = el.querySelector('.axylo-canvas canvas');
  if (!scene || !capture) return null;
  const c = capture.of(scene);
  return { plot: c.clip, centers: c.arcs };
}

/**
 * Wraps `lineDriver` to record committed newest X and xDomain directly from the driver's own
 * `measureAndRender` and `patchFast` commits, with zero DOM polling or MutationObserver overhead.
 */
export function wrapLineDriver(base) {
  let newestX = NaN;
  let xDomain = null;
  const listeners = new Set();
  const record = (state) => {
    if (!state?.plot) return;
    if (state.n > 0 && state.x) {
      const x = state.x[state.n - 1];
      if (Number.isFinite(x)) newestX = x;
    }
    if (state.xDomain && Number.isFinite(state.xDomain[0]) && Number.isFinite(state.xDomain[1])) {
      xDomain = [state.xDomain[0], state.xDomain[1]];
      for (const fn of [...listeners]) fn(xDomain);
    }
  };
  const driver = {
    ...base,
    measureAndRender(state, env, svg, ...rest) {
      const out = base.measureAndRender(state, env, svg, ...rest);
      record(state);
      return out;
    },
    ...(typeof base.patchFast === 'function' ? {
      patchFast(state, delta, svg) {
        const ok = base.patchFast(state, delta, svg);
        if (ok) record(state);
        return ok;
      },
    } : {}),
    ...(typeof base.viewFast === 'function' ? {
      viewFast(state, domain, svg) {
        const ok = base.viewFast(state, domain, svg);
        if (ok) record(state);
        return ok;
      },
    } : {}),
  };
  const matches = (d, lo, hi) => !!d
    && Math.abs(d[0] - lo) <= 1e-6 * Math.max(1, Math.abs(lo), Math.abs(hi))
    && Math.abs(d[1] - hi) <= 1e-6 * Math.max(1, Math.abs(lo), Math.abs(hi));
  return {
    driver,
    newestX: () => newestX,
    xDomain: () => xDomain,
    waitForDomain(lo, hi, chart, { frames = 60 } = {}) {
      if (matches(xDomain, lo, hi)) return Promise.resolve();
      const raf = globalThis.requestAnimationFrame ?? (f => setTimeout(f, 16));
      return Promise.resolve(chart.ready).then(() => {
        if (matches(xDomain, lo, hi)) return;
        return new Promise((resolve, reject) => {
          let left = frames;
          const done = (err) => {
            listeners.delete(onCommit);
            if (err) reject(err); else resolve();
          };
          const onCommit = (d) => { if (matches(d, lo, hi)) done(null); };
          listeners.add(onCommit);
          const tick = () => {
            if (matches(xDomain, lo, hi)) { done(null); return; }
            if (--left <= 0) {
              done(Object.assign(new Error(`axylo: zoom domain [${lo}, ${hi}] was not committed within ${frames} frames (last committed: ${xDomain ? `[${xDomain[0]}, ${xDomain[1]}]` : 'none'})`), { benchNotAdmitted: true }));
              return;
            }
            raf(tick);
          };
          raf(tick);
        });
      });
    },
  };
}

const VNEXT_MARK_SELECTORS = {
  donut: '.axylo-slice',
  histogram: 'path.axylo-bin',
  bar: '.axylo-bar',
  scatter: '.axylo-point, .axylo-series path',
  radar: 'polygon.axylo-area, path.axylo-area, circle.axylo-point',
  treemap: 'rect.axylo-tile, path.axylo-tile',
  sankey: 'rect.axylo-node, path.axylo-ribbon',
  chord: 'path.axylo-arc, path.axylo-ribbon',
  graph: 'circle.axylo-node, path.axylo-edge',
  parallel: 'path.axylo-line, path.axylo-band, path.axylo-median',
};

/** Counts nonempty committed mark elements for a vNext chart kind. */
export function vnextMarkCount(svg, kind) {
  if (!svg) return 0;
  const selector = VNEXT_MARK_SELECTORS[kind] ?? '.axylo-series path, path.axylo-line, .axylo-area';
  const classed = Array.from(svg.querySelectorAll(selector)).filter(n => {
    const tag = (n.tagName ?? n.tag ?? '').toLowerCase();
    if (tag === 'g') return false;
    if (tag === 'path') return (n.getAttribute('d')?.length ?? 0) > 2;
    if (tag === 'polygon') return (n.getAttribute('points')?.trim().length ?? 0) > 0;
    if (tag === 'rect') {
      const w = Number(n.getAttribute('width') ?? n.width?.baseVal?.value ?? 0);
      const h = Number(n.getAttribute('height') ?? n.height?.baseVal?.value ?? 0);
      return w > 0 && h > 0;
    }
    return true;
  }).length;
  if (classed > 0) return classed;
  if (kind === 'donut') return svg.querySelectorAll('path[d*="A"]').length;
  if (kind === 'bar' || kind === 'histogram') return Array.from(svg.querySelectorAll('rect')).filter(r => !r.closest('clipPath')).length;
  return Array.from(svg.querySelectorAll('path')).filter(p => !p.closest('.axylo-axis, .axylo-grid') && (p.getAttribute('d')?.length ?? 0) > 2).length;
}

/** Sums `translate(tx, ty)` (and `translate(tx)`) transforms on `node` and its ancestors up to `svg`. */
export function translationOf(node, svg) {
  let tx = 0, ty = 0;
  for (let n = node; n && n !== svg; n = n.parentNode) {
    const t = n.getAttribute?.('transform');
    if (!t) continue;
    for (const m of t.matchAll(/translate\(\s*([-+.\deE]+)(?:[\s,]+([-+.\deE]+))?\s*\)/g)) { tx += Number(m[1]); ty += Number(m[2] ?? 0); }
  }
  return [tx, ty];
}

/** Moves flat [x0, y0, x1, y1, ...] polylines by (tx, ty); a no-op copy-free return for zero offsets. */
export function translatePolylines(polylines, tx, ty) {
  if (!tx && !ty) return polylines;
  return polylines.map(line => { const out = Array.from(line); for (let i = 0; i < out.length; i += 2) { out[i] += tx; out[i + 1] += ty; } return out; });
}

// Legacy Axylo draws series into .axylo-scene; vNext into .axylo-series groups and path.axylo-line.
const STROKE_PATHS = '.axylo-scene path, .axylo-series path, path.axylo-line';

/** The series strokes and plot rectangle, from the SVG marks (no capture needed: they are in the DOM). */
export function svgStrokes(el, style = p => getComputedStyle(p)) {
  const svg = el.querySelector('svg.axylo-svg') ?? el.querySelector('svg');
  if (!svg) return null;
  const strokes = [];
  const bySeries = new Map();
  let plot = null;
  // querySelectorAll over a selector list returns each element once, in document order (chunk order).
  for (const p of svg.querySelectorAll(STROKE_PATHS)) {
    if (p.closest('.axylo-grid, .axylo-axis, clipPath, defs')) continue;
    const d = p.getAttribute('d');
    if (!d || !d.trim()) continue;
    const parsed = parsePolylines(d);
    if (!parsed || !parsed.length) continue;
    const cs = style(p);
    if (!cs.stroke || cs.stroke === 'none' || (cs.fill && cs.fill !== 'none' && cs.fill !== 'transparent' && cs.fill !== 'rgba(0, 0, 0, 0)')) continue;
    const [tx, ty] = translationOf(p, svg);
    const polylines = translatePolylines(parsed, tx, ty);
    const series = p.getAttribute('data-series') ?? p.closest('[data-series]')?.getAttribute('data-series') ?? null;
    if (series !== null && bySeries.has(series)) bySeries.get(series).polylines.push(...polylines);
    else { const s = { color: cs.stroke, polylines: [...polylines] }; if (series !== null) { s.series = series; bySeries.set(series, s); } strokes.push(s); }
    plot ??= clipRectOf(svg, p);
  }
  return { plot, strokes };
}

/** The same from the canvas capture (probe runs): strokes drawn on the scene canvas since its last full clear. */
function canvasStrokes(el, capture) {
  const scene = el.querySelector('.axylo-canvas canvas');
  if (!scene || !capture) return null;
  const { strokes, clip } = capture.of(scene);
  return { plot: clip, strokes: strokes.filter(s => !s.path2d && s.polylines.length) };
}

function svgRectangles(el) {
  const groups = el.querySelectorAll('svg.axylo-svg .axylo-scene > g');
  return Array.from(groups, group => Array.from(group.querySelectorAll('rect'))
    .filter(rect => !rect.style.fill && getComputedStyle(rect).fill !== 'none')
    .map(rect => ({ x: rect.x.baseVal.value, y: rect.y.baseVal.value,
      width: rect.width.baseVal.value, height: rect.height.baseVal.value }))).filter(group => group.length);
}

// A two-decimal SVG height can represent several integers on a tall count scale.
// The public table exposes exact counts (the options allow at most 100 bins, one page).
function tableCounts(el) {
  const toggle = el.querySelector('.axylo-control[aria-expanded="false"]');
  if (!toggle) return [];
  toggle.click();
  try {
    return Array.from(el.querySelectorAll('.axylo-table tbody tr'), row => {
      const text = row.querySelector('td')?.textContent?.trim() ?? '';
      return /^[\d,]+$/.test(text) ? Number(text.replaceAll(',', '')) : null;
    });
  } finally { toggle.click(); }
}

function donutSlices(el, plot) {
  const entries = el.querySelectorAll('.axylo-legend-list > li');
  return Array.from(el.querySelectorAll('svg.axylo-svg .axylo-scene > g > path'), (path, i) => {
    const d = path.getAttribute('d') ?? '';
    const start = /^M([-.\d]+) ([-.\d]+)/.exec(d);
    const arcs = [...d.matchAll(/A([.\d]+) [\d.]+ 0 ([01]) ([01]) ([-.\d]+) ([-.\d]+)/g)];
    const outer = arcs[0], inner = arcs.find(a => a[3] === '0');
    if (!start || !outer || !inner || getComputedStyle(path).fill === 'none') return null;
    const radius = Number(outer[1]);
    const cx = plot.x + plot.width / 2, cy = plot.y + plot.height / 2;
    if (Math.abs(Math.hypot(start[1] - cx, start[2] - cy) - radius) > 0.02
      || Math.abs(Math.hypot(outer[4] - cx, outer[5] - cy) - radius) > 0.02) return null;
    const startAngle = Math.atan2(start[2] - cy, start[1] - cx);
    const chord = Math.hypot(start[1] - outer[4], start[2] - outer[5]);
    const minor = 2 * Math.asin(Math.min(1, chord / (2 * radius)));
    const sweep = arcs.length === 4 ? 2 * Math.PI : outer[2] === '1' ? 2 * Math.PI - minor : minor;
    const entry = entries[i];
    const text = entry?.querySelector('.axylo-legend-value')?.textContent ?? '';
    return { label: entry?.querySelector('.axylo-legend-name')?.textContent, value: Number(text.split(' ')[0].replaceAll(',', '')),
      cx, cy, startAngle, sweep, outerRadius: radius, innerRadius: Number(inner[1]) };
  });
}

// vNext (axylo/shell): charts are mount()-based drivers with plugin features; readiness is the handle's own
// `ready` promise (resolves after the frame that committed the latest update), streaming is the `stream` feature's
// capability, zoom the `zoom` capability, hover the `tooltip` feature. vNext has no benchmark hook: what the library
// does not read back (committed domains, kept indexes, owned bytes) is reported as not available, never inferred
// from the inputs.
const VNEXT_NA = 'vNext exposes no committed-view readback (no __bench hook)';
export function vnextOptions(kind, fix, opts = {}) {
  const label = fix.title ?? 'Benchmark';
  if (kind === 'sankey') return { label, nodes: fix.labels.map(id => ({ id })), links: Array.from(fix.value, (value, i) => ({ source: fix.source[i], target: fix.target[i], value })) };
  if (kind === 'chord') return { label, labels: fix.labels, matrix: Array.from({ length: fix.groups }, (_, i) => Array.from(fix.matrix.subarray(i * fix.groups, (i + 1) * fix.groups))) };
  if (kind === 'graph') return { label, nodes: Array.from({ length: fix.nodes }, (_, i) => ({ id: `n${i}` })), edges: Array.from(fix.source, (source, i) => ({ source, target: fix.target[i] })) };
  if (kind === 'parallel') return { label, dimensions: fix.dims.map((values, i) => ({ label: fix.names[i], values })) };
  if (kind === 'radar') return { label, axes: fix.labels, series: fix.ys.map((values, i) => ({ name: fix.names[i], values })) };
  if (kind === 'treemap') return { label, data: fix.tree };
  if (kind === 'donut') return { label, data: Array.from(fix.labels, (l, i) => ({ label: String(l), value: fix.values[i] })) };
  if (kind === 'histogram') return { label, values: fix.values, ...(fix.bins ? { bins: fix.bins } : {}) };
  if (kind === 'scatter') return { label, series: [{ name: fix.names?.[0] ?? 'Series 1', x: fix.x, y: fix.ys[0] }] };
  const series = fix.names.map((name, i) => ({ name, values: fix.ys[i] }));
  if (kind === 'bar') return { label, data: { categories: Array.from(fix.categories, String), series } };
  return { label, data: { x: fix.x, series } };
}
function createVNext(A, el, fix, opts, kind) {
  const features = [];
  if (opts.window) {
    if (typeof A.stream !== 'function') throw new Error('axylo: this vNext build does not export stream()');
    features.push(A.stream({ keep: opts.window }));
  }
  // vNext has no hover event: the tooltip's text(index) callback is the committed hit, so it records the index.
  // The callback's text is what the readout check searches for, so the hit assertion stays tied to displayed text.
  let hovered = NaN, shown = null;
  let fmt, counts;
  const valueAt = i => kind === 'donut' ? fix.values[i] : kind === 'histogram' ? (counts ??= histogramCounts(fix))[i] : fix.ys[0][i];
  const textFor = i => { fmt ??= new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 }); return fmt.format(valueAt(i)); };
  if (opts.hover && typeof A.tooltip === 'function') {
    // Multi-series line hit indexes are series-major (series * rows + row): decode to the row and show that series.
    const rows = kind === 'line' && fix.x ? fix.x.length : 0;
    features.push(A.tooltip({ text(index) {
      if (rows > 0 && index >= rows) { const s = Math.floor(index / rows), r = index - s * rows; hovered = r; fmt ??= new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 }); return (shown = fmt.format(fix.ys[s][r])); }
      hovered = index; return (shown = textFor(index));
    } }));
  }
  if (opts.zoom && typeof A.zoom === 'function') features.push(A.zoom());
  const options = vnextOptions(kind, fix, opts);
  const tracker = kind === 'line' && A.lineDriver && typeof A.mount === 'function' ? wrapLineDriver(A.lineDriver) : null;
  const chart = tracker
    ? A.mount(el, tracker.driver, { options: { ...options }, ...(features.length ? { features } : {}) })
    : A[kind](el, options, features.length ? { features } : undefined);
  // vNext line has no compact flag: the compact workload is a benchmark-side marks-only rendering applied after the
  // committed frame, inside ready, so its cost is timed. Marks stay visible; axes, grid, legend and controls are
  // hidden; the figure stays a named, described image with no tab stops.
  // Seed the stream ring with the fixture so streamLength matches before timed appends.
  const seeded = opts.window && chart.stream ? chart.ready.then(() => chart.stream.appendBatch(fix.x, fix.ys)) : null;
  void seeded;
  let compactSettled = false;
  const compactReady = !opts.compact ? null : chart.ready.then(() => {
    // SVG ignores the hidden attribute in some engines, so display:none is set explicitly.
    for (const n of el.querySelectorAll('.axylo-axis, .axylo-grid, .axylo-legend, .axylo-controls, button')) {
      n.setAttribute('hidden', '');
      n.style.display = 'none';
    }
    for (const n of el.querySelectorAll('[tabindex]')) n.removeAttribute('tabindex');
    const svg = el.querySelector('svg');
    if (svg) {
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', options.label);
      // Reuse the figure's own description so aria-describedby resolves to its nonempty text.
      const figure = el.querySelector('[aria-describedby]');
      const ids = figure && figure !== svg ? figure.getAttribute('aria-describedby') : null;
      const described = ids && ids.split(/\s+/).some(id => (document.getElementById(id)?.textContent ?? '').trim());
      if (described) svg.setAttribute('aria-describedby', ids);
      else svg.setAttribute('aria-description', 'Compact marks-only rendering; axes and controls omitted');
    }
    compactSettled = true;
  });
  let zoomCommit = null;
  return {
    chart,
    get ready() { return compactReady && !compactSettled ? compactReady : zoomCommit ?? chart.ready; },
    append(x, ys) {
      chart.stream.append(x, ...ys.map(v => (v === v ? v : NaN)));
    },
    drawnNewestX: () => tracker ? tracker.newestX() : NaN,
    zoom(lo, hi) {
      if (!chart.zoom) return Promise.reject(new Error('axylo: zoom feature not installed'));
      chart.zoom.setDomain([lo, hi]);
      if (!tracker) return Promise.reject(Object.assign(new Error('axylo: committed zoom readback requires wrapped lineDriver'), { benchNotAdmitted: true }));
      return (zoomCommit = tracker.waitForDomain(lo, hi, chart));
    },
    hoverTarget: () => el.querySelector('svg') ?? el,
    hoverGeometry() {
      const svg = el.querySelector('svg');
      if (!svg) return null;
      const origin = svg.getBoundingClientRect();
      const clipRect = svg.querySelector('clipPath rect');
      const plot = clipRect
        ? {
            left: origin.left + Number(clipRect.getAttribute('x') ?? 0),
            top: origin.top + Number(clipRect.getAttribute('y') ?? 0),
            width: Number(clipRect.getAttribute('width') ?? origin.width),
            height: Number(clipRect.getAttribute('height') ?? origin.height),
          }
        : { left: origin.left, top: origin.top, width: origin.width, height: origin.height };
      if (kind === 'bar' || kind === 'histogram') {
        const rects = Array.from(svg.querySelectorAll('rect')).filter(r => !r.closest('clipPath') && r.width.baseVal.value > 0 && r.height.baseVal.value > 0);
        const marks = rects.map(r => {
          const b = r.getBoundingClientRect();
          return [b.left + b.width / 2, b.top + b.height / 2];
        });
        return { plot, marks };
      }
      if (kind === 'donut') {
        const paths = Array.from(svg.querySelectorAll('path[d*="A"]'));
        const marks = paths.map(p => {
          const b = p.getBoundingClientRect();
          return [b.left + b.width / 2, b.top + b.height / 2];
        });
        return { plot, marks };
      }
      if (!fix.x || fix.x.length === 0) return null;
      const xDomain = [fix.x[0], fix.x[fix.x.length - 1]];
      if (kind === 'scatter') {
        let minY = Infinity, maxY = -Infinity;
        for (let i = 0; i < fix.ys[0].length; i++) {
          const v = fix.ys[0][i];
          if (v < minY) minY = v;
          if (v > maxY) maxY = v;
        }
        return { plot, xDomain, yDomain: [minY, maxY] };
      }
      return { plot, xDomain };
    },
    hoveredIndex: () => hovered,
    readoutShows(i) {
      if (!(hovered === i)) return false;
      const want = shown ?? textFor(i);
      const box = el.querySelector('.axylo-tooltip');
      return !!box && !box.hidden && box.textContent.trim() === want;
    },
    memory: () => ({ na: 'vNext has no owned-buffer count (__bench.memory() is a legacy hook)' }),
    themeColors() {
      const root = el.querySelector('.axylo') ?? el.firstElementChild ?? el;
      const expected = (fix.names ?? ['Series 1']).map((_, i) => {
        const s = document.createElement('span');
        s.style.color = `var(--axylo-series-${i + 1}, var(--axylo-default-series-${i + 1}))`;
        root.appendChild(s);
        const c = getComputedStyle(s).color;
        s.remove();
        return c;
      });
      const svg = el.querySelector('svg');
      const marks = svg
        ? Array.from(svg.querySelectorAll('path[fill="none"]'))
            .filter(p => !p.closest('.axylo-axis, .axylo-grid'))
            .map(p => getComputedStyle(p).stroke)
            .filter(c => c && c !== 'none')
        : [];
      return { expected, marks };
    },
    describe({ probe } = {}) {
      const svg = el.querySelector('svg');
      const marks = vnextMarkCount(svg, kind);
      return {
        vnext: true,
        reads: 'vNext committed DOM only: chart-specific mark elements under the chart svg, stream length from the stream capability, committed xDomain from lineDriver',
        renderer: rendererIn(el), ...(fix.kind ? { kind } : {}), hasMarks: marks > 0, marks,
        ...(chart.stream ? { streamLength: chart.stream.length() } : {}),
        ...(probe === 'geometry' && (kind === 'line' || kind === 'area') ? { geometry: svgStrokes(el) } : {}),
        // Only the committed xDomain recorded after measureAndRender / patchFast, never an uncommitted zoom request.
        x: tracker ? tracker.xDomain() : null, y: null, na: VNEXT_NA,
      };
    },
    destroy: () => chart.destroy(),
  };
}

// Kinds with a tree-shaken ESM bundle (bench/build.mjs ESM_KINDS: one public chart subpath plus the stream, zoom
// and tooltip features), for the axylo-esm adapter.
export const ESM_KINDS = ['line', 'donut', 'scatter', 'bar', 'area', 'histogram'];
const pageKind = () => {
  const q = new URLSearchParams(globalThis.location?.search ?? '');
  let params = {};
  try { params = JSON.parse(q.get('params') ?? '{}'); } catch { /* the page reports the bad parameters itself */ }
  return params.kind ?? (q.get('workload') === 'scatter' ? 'scatter' : 'line');
};

export function axyloAdapter(id, fixed = {}, { esm = false } = {}) {
  let hasCanvasMarks = true;
  let instrumented = true, vnext = false;
  const resolve = params => {
    const p = { build: 'prod', ...params, ...fixed };
    if (p.renderer !== undefined && !['canvas', 'svg'].includes(p.renderer)) throw new Error(`axylo: renderer must be canvas or svg, got ${p.renderer}`);
    if (!hasCanvasMarks && p.renderer === 'canvas') throw new Error('axylo: this artifact draws marks with SVG only');
    if (!FILES[p.build]) throw new Error(`axylo: build must be prod, release or dev, got ${p.build}`);
    return p;
  };
  let loadError = null;
  const fileFor = build => (build === 'prod' && !instrumented ? FILES.release : FILES[build]);
  return {
    id,
    library: 'Axylo',
    version: __VERSIONS__.axylo,
    config: 'default',
    configFor: params => {
      const p = resolve(params);
      const renderer = !hasCanvasMarks ? 'SVG marks' : p.renderer
        ? `${p.renderer} mark renderer (__renderer: '${p.renderer}')` : 'the public default mark renderer (no __renderer)';
      return `default options, ${renderer}, ${BUILD_LABEL[p.build]}`;
    },
    bundleFor: params => esm ? `axylo-esm/${pageKind()}.js (release recipe, tree-shaken subpath)` : fileFor(resolve(params).build).slice(2),
    resolvedParams: resolve,
    expectRendererFor: params => resolve(params).renderer ?? (hasCanvasMarks ? null : 'svg'),
    async load(params) {
      // The selected adapter bytes stay identical across builds. Load capabilities before the timed window.
      const response = await fetch(new URL('../axylo/capabilities.json', import.meta.url));
      if (!response.ok) throw new Error('axylo: could not read the artifact capabilities');
      const { canvasMarks, instrumented: hook = true, vnext: shell = false } = await response.json();
      // Artifacts without instrumented sources have no axylo.bench.iife.min.js: prod loads the release bytes.
      instrumented = hook !== false;
      vnext = shell === true;
      if (typeof canvasMarks !== 'boolean') throw new Error('axylo: invalid artifact capabilities');
      hasCanvasMarks = canvasMarks;
      const p = resolve(params);
      globalThis.__AXYLO_BENCH__ = true;
      if (vnext) {
        const cssError = await loadStylesheet(new URL('../axylo/style.css', import.meta.url).href);
        if (cssError) { loadError = cssError; return; }
      }
      if (esm) {
        // Only the kind this page measures is loaded, before the timed window; the release recipe has no hook.
        const kind = pageKind();
        if (!vnext) { loadError = 'axylo-esm: the artifact has no vNext subpath sources'; return; }
        if (!ESM_KINDS.includes(kind)) { loadError = `axylo-esm: no tree-shaken bundle for ${kind}`; return; }
        try { globalThis.Axylo = { ...(await import(new URL(`../axylo-esm/${encodeURIComponent(kind)}.js`, import.meta.url).href)) }; }
        catch (e) { loadError = `axylo-esm: could not load the ${kind} bundle (${e?.message ?? e})`; }
        return;
      }
      loadError = await loadScript(fileFor(p.build));
    },
    available(workload, params = {}) {
      const supported = kindAvailability('Axylo', workload, params);
      if (supported && !supported.ok) return supported;
      const kind = params.kind ?? (workload === 'scatter' ? 'scatter' : 'line');
      if (vnext && workload === 'zoom' && kind !== 'line') {
        return { ok: false, reason: `vNext zoom() only supports line charts, not ${kind}` };
      }
      const A = globalThis.Axylo;
      if (!A) return { ok: false, reason: loadError ?? 'the Axylo script did not define the Axylo global' };
      // The mixed holdout dashboard mounts one chart of each listed kind.
      for (const k of kind === 'mixed' ? MIXED_DASHBOARD : [kind]) if (typeof A[k] !== 'function') return { ok: false, reason: `the Axylo build does not export ${k}()` };
      return { ok: true };
    },
    create(el, fix, opts = {}) {
      const p = resolve(opts.params);
      const renderer = hasCanvasMarks && p.renderer ? { __renderer: p.renderer } : {};
      const A = globalThis.Axylo;
      let chart;
      const kind = fix.kind ?? opts.kind ?? 'line';
      if (vnext && typeof A.mount === 'function') return createVNext(A, el, fix, opts, kind);
      const common = { title: fix.title ?? 'Benchmark', ...(opts.compact ? { compact: true } : {}), ...renderer };
      if (kind === 'donut') {
        chart = A.donut(el, { ...common, ...(opts.dashboard ? { legend: 'right' } : {}), data: { columns: { label: fix.labels, value: fix.values } }, label: 'label', value: 'value' });
      } else if (kind === 'histogram') {
        chart = A.histogram(el, { ...common, values: fix.values, ...(fix.bins ? { bins: fix.bins } : {}) });
      } else if (kind === 'scatter') {
        chart = A.scatter(el, { data: { columns: { x: fix.x, y: fix.ys[0] } }, x: { field: 'x', type: 'number' }, y: 'y', title: fix.title ?? 'Benchmark', ...renderer });
      } else {
        const columns = kind === 'bar' ? { category: fix.categories } : { t: fix.x };
        fix.names.forEach((n, i) => { columns[n] = fix.ys[i]; });
        chart = A[kind](el, {
          ...common, data: { columns }, x: kind === 'bar' ? { field: 'category', type: 'category' } : { field: 't', type: 'time', timeZone: 'UTC' }, y: fix.names,
        });
      }
      const hook = chart.__bench;
      let ready;
      const sanity = p.build === 'release';
      if (!hook && sanity) {
        // The shipped bytes have no hook: readiness is two animation frames, a guess, so a release run is a sanity
        // run (does the shipped bundle draw a chart without errors), never a timing for an endpoint.
        ready = new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      } else if (!hook) {
        ready = Promise.reject(Object.assign(new Error(NO_HOOK), { benchNotAdmitted: true }));
        ready.catch(() => {}); // the page reads the reason; avoid an unhandled-rejection report
      }
      // The newest x the chart has drawn, for the streaming reader. Constant time: ready() called right after an
      // append resolves after the frame that drew that append's revision, so that sample's x is then drawn. No
      // describe() scan, inside or outside the measured window.
      let drawnNewest = NaN;
      const drew = x => () => { if (!(drawnNewest >= x)) drawnNewest = x; };
      if (opts.window) void Promise.resolve(hook ? hook.ready() : ready).then(drew(fix.x[fix.x.length - 1]), () => {});
      let hovered = NaN;
      let counts, ring;
      if (opts.hover) chart.on('hover', pt => {
        if (!pt) hovered = NaN;
        else if (kind === 'histogram') hovered = fix.max === fix.min ? 0 : Math.floor((pt.x - fix.min) / (fix.max - fix.min) * fix.bins);
        else if (kind === 'donut' && ring) hovered = ring.labels.indexOf(pt.x);
        else hovered = pt.index;
      });
      let fmt;
      return {
        chart,
        get ready() { return hook ? hook.ready() : ready; }, // re-evaluated: the page awaits it again after a resize or zoom
        append(x, ys) {
          const row = { t: x };
          fix.names.forEach((n, i) => { row[n] = ys[i] === ys[i] ? ys[i] : null; });
          chart.append([row], { keep: opts.window });
          hook?.ready().then(drew(x));
        },
        drawnNewestX: () => drawnNewest,
        zoom: (lo, hi) => chart.zoom([lo, hi]),
        hoverTarget: () => el.querySelector('.axylo-plot') ?? el,
        // Where data maps on screen, read before the timed window: the plot rectangle from the library's hook when it
        // reports one (`plot`, CSS px in the plot container), else the SVG renderer's clip rectangle; the canvas
        // renderer without the hook has none, and W-hover then reports "not available".
        hoverGeometry() {
          if (!hook) return null;
          const d = hook.describe();
          const container = el.querySelector('.axylo-plot');
          let rect = null, origin = null;
          if (d.plot && container) { rect = d.plot; origin = container.getBoundingClientRect(); }
          else {
            const svg = el.querySelector('svg.axylo-svg');
            const path = svg?.querySelector('.axylo-scene path[clip-path]');
            if (path) { rect = clipRectOf(svg, path); origin = svg.getBoundingClientRect(); }
          }
          if (!rect) return null;
          const plot = { left: origin.left + rect.x, top: origin.top + rect.y, width: rect.width, height: rect.height };
          if (kind === 'donut') {
            ring = groupedDonut(fix);
            let sum = 0;
            const radius = Math.min(plot.width, plot.height) * 0.4;
            const marks = Array.from(ring.values, value => {
              const angle = (sum + value / 2) / fix.total * 2 * Math.PI;
              sum += value;
              return [plot.left + plot.width / 2 + radius * Math.sin(angle), plot.top + plot.height / 2 - radius * Math.cos(angle)];
            });
            return { plot, marks };
          }
          if (kind === 'bar' || kind === 'histogram') {
            if (kind === 'histogram') counts = histogramCounts(fix);
            const marks = (svgRectangles(el)[0] ?? []).map(r =>
              [origin.left + r.x + r.width / 2, origin.top + r.y + (r.height || -2) / 2]);
            return { plot, marks };
          }
          if (!d.xDomain) return null;
          if (kind === 'scatter') return { plot, xDomain: d.xDomain, yDomain: d.yDomain };
          return { plot, xDomain: d.xDomain };
        },
        hoveredIndex: () => hovered,
        // The readout shows datum i when the visible tooltip (or the readout strip) has a value row reading exactly
        // the datum's y in the spec's readout format (F6, en-US). Exact text: "10.24" does not show 1.
        readoutShows(i) {
          fmt ??= new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 });
          const value = kind === 'donut' ? (ring ?? fix).values[i] : kind === 'histogram' ? counts?.[i] : fix.ys[0][i];
          const want = fmt.format(value);
          for (const box of [el.querySelector('.axylo-tooltip'), el.querySelector('.axylo-readout')]) {
            if (!box || box.hidden) continue;
            for (const v of box.querySelectorAll('.axylo-tooltip-value')) {
              const text = v.textContent.trim();
              if (text === want || (kind === 'donut' && text.split(' (')[0] === want)) return true;
            }
          }
          return false;
        },
        // P7: bytes in buffers the library holds beyond the caller's columns, counted by the library. Needs
        // `__bench.memory()` (see README, "What the harness needs from the library"); absent, not available.
        memory: () => (typeof hook?.memory === 'function' ? (m => ({ bytes: m.bytes, buffers: m.buffers }))(hook.memory()) : { na: 'this Axylo build has no __bench.memory() owned-buffer count' }),
        themeColors(_el, { capture } = {}) {
          // Expected: the color the library assigns each series in the current scheme, through the custom property
          // it sets on the chart root (--axylo-series-color-N), resolved by the browser on a probe element.
          const root = el.querySelector('[data-axylo-scheme]') ?? el.firstElementChild ?? el;
          const expected = fix.names.map((_, i) => {
            const s = document.createElement('span');
            s.style.color = `var(--axylo-series-color-${i + 1})`;
            root.appendChild(s);
            const c = getComputedStyle(s).color;
            s.remove();
            return c;
          });
          const r = rendererIn(el).dom === 'svg' || rendererIn(el).kind === 'svg' ? svgStrokes(el) : canvasStrokes(el, capture);
          const marks = (r?.strokes ?? []).filter(s => vertexCount(s.polylines) >= 3).map(s => s.color);
          return { expected, marks };
        },
        describe({ capture, probe } = {}) {
          if (!hook && sanity) {
            const r = rendererIn(el);
            const marks = kind === 'donut' ? el.querySelectorAll('.axylo-scene > g > path[d*="A"]').length
              : kind === 'histogram' || kind === 'bar' ? svgRectangles(el).flat().filter(r => r.height > 0 && r.width > 0).length
              : kind === 'scatter' && fix.kind ? scatterPoints(el, capture)?.centers.length
              : r.kind === 'svg' ? (svgStrokes(el)?.strokes.length ?? 0) : (el.querySelector('.axylo-canvas canvas')?.width ?? 0);
            return { sanity: true, reads: 'release build: no hook; renderer elements and whether marks exist', renderer: r, hasMarks: marks > 0 };
          }
          if (!hook) return null;
          const d = hook.describe();
          const renderer = rendererIn(el, d.renderer ?? null);
          if (kind === 'donut') return { kind, renderer, plot: d.plot, slices: d.plot ? donutSlices(el, d.plot) : [] };
          if (kind === 'bar' || kind === 'histogram') {
            const seen = { kind, renderer, x: d.xDomain, y: d.yDomain, plot: d.plot, rectangles: svgRectangles(el) };
            if (kind === 'histogram' && d.plot && d.yDomain && (d.yDomain[1] - d.yDomain[0]) * 0.011 >= d.plot.height) {
              seen.binCounts = tableCounts(el);
            }
            return seen;
          }
          const dom = renderer.dom ?? renderer.kind;
          let drawnPixels = null, drawnPoints = null;
          if (probe === 'geometry') {
            if (kind === 'scatter') drawnPoints = scatterPoints(el, capture);
            else drawnPixels = dom === 'svg' ? svgStrokes(el) : canvasStrokes(el, capture);
          }
          // Per series: the library's kept indexes (with run starts when it reports them); a stream's kept indexes
          // are rows of the individual append calls, which this readback does not map, so they are not used there.
          const drawnOf = s => {
            if (kind === 'scatter') return { kind: 'points' };
            if (Array.isArray(s.kept) && (!opts.window || s.keptBasis === 'window')) return Array.isArray(s.breaks) ? { kind: 'indices', paths: keptPaths(s.kept, s.breaks), source: 'kept + breaks' } : { kind: 'kept', kept: s.kept };
            if (drawnPixels) return { kind: 'pixels' };
            return { kind: 'not-captured', reason: opts.window ? 'stream: kept indexes refer to append calls; strokes captured only in the probe run' : 'this Axylo build reports no kept indexes; strokes are captured only in the probe run' };
          };
          return {
            reads: 'Axylo chart.__bench.describe(): committed view xDomain/yDomain; per series slots held, first and last x, non-value slots, kept indexes (and run starts when reported); renderer reported by the library and read from the mark elements; strokes or markers in probe runs',
            renderer, ...(fix.kind ? { kind } : {}),
            ...(kind === 'area' ? { areaFills: [...el.querySelectorAll('.axylo-scene > path')].filter(p =>
              p.style.fillOpacity === '0.25' && p.getAttribute('d')?.includes('Z') && getComputedStyle(p).fill !== 'none').length } : {}),
            x: d.xDomain, y: d.yDomain,
            series: d.series.map(s => ({ points: s.points, oldestX: s.oldestX, newestX: s.newestX, missing: s.missing, drawn: drawnOf(s) })),
            ...(drawnPixels ? { drawnPixels } : {}),
            ...(drawnPoints ? { drawnPoints } : {}),
          };
        },
        destroy: () => chart.destroy(),
      };
    },
  };
}
