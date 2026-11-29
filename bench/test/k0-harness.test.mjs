// Phase K0 harness qualification: release-byte parity, renderer attribution, vNext SVG strokes, commit-observed
// stream/zoom readiness, platform counters and the E2 holdout fixtures. Expected values come from the K0 task text
// and the fixture definitions, not from running the implementation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { attributeRenderer } from '../lib/driver.mjs';
import { svgStrokes, translationOf, wrapLineDriver, vnextOptions } from '../src/adapters/axylo-common.js';
import { platformCounters } from '../src/counters.js';
import { fixedMarginal } from '../src/stats.js';
import { workloadData, checksum, holdoutKinds, MIXED_DASHBOARD } from '../src/fixtures.js';
import { multiParams, kindAvailability } from '../src/multichart.js';

const BENCH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.resolve(BENCH, '..');

// ── renderer attribution ───────────────────────────────────────────────────────────────────────
const proc = (id, type = 'renderer') => ({ id, type });

test('renderer: the one renderer that appeared after the page opened is the page, whatever the CPU says', () => {
  const r = attributeRenderer({ prePids: [10, 11], finalProcs: [proc(10), proc(11), proc(12), proc(1, 'GPU')], memPids: [[10, 11, 12]], cpu: { a: { 10: 0, 11: 0, 12: 0 }, b: { 10: 0, 11: 0, 12: 0 } } });
  assert.deepEqual(r, { pagePid: 12, pidSource: 'new-renderer' });
});

test('renderer: a spare tie at zero CPU growth is ambiguous, never the first spare', () => {
  const cpu = { 'create:start': { 10: 5, 11: 7 }, 'create:end': { 10: 5, 11: 7 } };
  assert.deepEqual(attributeRenderer({ prePids: [10, 11], finalProcs: [proc(10), proc(11)], memPids: [], cpu }), { pagePid: null, pidSource: 'ambiguous' });
});

test('renderer: a positive tie is ambiguous; a unique strictly larger positive growth is taken', () => {
  const tie = { s: { 10: 0, 11: 0 }, e: { 10: 3, 11: 3 } };
  assert.equal(attributeRenderer({ prePids: [10, 11], finalProcs: [proc(10), proc(11)], cpu: tie }).pidSource, 'ambiguous');
  const clear = { s: { 10: 0, 11: 0 }, e: { 10: 3, 11: 9 } };
  assert.deepEqual(attributeRenderer({ prePids: [10, 11], finalProcs: [proc(10), proc(11)], cpu: clear }), { pagePid: 11, pidSource: 'cpu-delta' });
});

test('renderer: a re-used PID (present before) or two new renderers fall back to CPU, and a new one missing from memory samples is not taken', () => {
  // The page reuses PID 10, which existed before: not "new"; CPU decides.
  const cpu = { s: { 10: 0, 11: 0 }, e: { 10: 4, 11: 1 } };
  assert.deepEqual(attributeRenderer({ prePids: [10, 11], finalProcs: [proc(10), proc(11)], cpu }), { pagePid: 10, pidSource: 'cpu-delta' });
  // Two new renderers: not unique.
  assert.equal(attributeRenderer({ prePids: [], finalProcs: [proc(20), proc(21)], cpu: {} }).pidSource, 'ambiguous');
  // A new renderer that no memory sample saw is not the sampled page.
  assert.equal(attributeRenderer({ prePids: [], finalProcs: [proc(20)], memPids: [[30]], cpu: {} }).pidSource, 'ambiguous');
});

// ── SVG strokes (a minimal DOM: just what svgStrokes reads) ───────────────────────────────────────
class Node {
  constructor(tag, attrs = {}, classes = []) { this.tag = tag; this.attrs = attrs; this.classes = classes; this.children = []; this.parentNode = null; }
  add(...kids) { for (const k of kids) { k.parentNode = this; this.children.push(k); } return this; }
  getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; }
  *walk() { for (const c of this.children) { yield c; yield* c.walk(); } }
  matches(sel) {
    return sel.split(',').map(s => s.trim()).some(one => {
      const parts = one.split(/\s+/);
      const self = parts[parts.length - 1];
      if (!simple(this, self)) return false;
      if (parts.length === 1) return true;
      for (let n = this.parentNode; n; n = n.parentNode) if (simple(n, parts[0])) return true;
      return false;
    });
  }
  closest(sel) { for (let n = this; n; n = n.parentNode) if (n.matches?.(sel)) return n; return null; }
  querySelectorAll(sel) { return [...this.walk()].filter(n => n.matches(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}
function simple(n, s) {
  const m = /^([a-zA-Z]*)((?:\.[\w-]+)*)(?:\[([\w-]+)\])?$/.exec(s);
  if (!m) return false;
  if (m[1] && n.tag !== m[1]) return false;
  for (const c of m[2].split('.').filter(Boolean)) if (!n.classes.includes(c)) return false;
  if (m[3] && !(m[3] in n.attrs)) return false;
  return true;
}
const stroked = () => ({ stroke: 'rgb(1, 2, 3)', fill: 'none' });

test('svgStrokes reads vNext .axylo-series paths and path.axylo-line, skipping grid, empty and filled paths', () => {
  const svg = new Node('svg', {}, ['axylo-svg']);
  const series = new Node('g', {}, ['axylo-series']);
  series.add(new Node('path', { d: 'M0 0L10 10' }), new Node('path', { d: '' }));
  const grid = new Node('g', {}, ['axylo-grid']).add(new Node('path', { d: 'M0 5L100 5' }, ['axylo-line']));
  const fill = new Node('path', { d: 'M1 1L2 2', 'data-fill': '1' }, ['axylo-line']);
  svg.add(series, grid, fill);
  const el = new Node('div').add(svg);
  const r = svgStrokes(el, p => (p.attrs['data-fill'] ? { stroke: 'red', fill: 'blue' } : stroked()));
  assert.equal(r.strokes.length, 1);
  assert.deepEqual(r.strokes[0].polylines, [[0, 0, 10, 10]]);
});

test('svgStrokes applies translate(tx, ty) on the path and its ancestor groups', () => {
  const svg = new Node('svg', {}, ['axylo-svg']);
  const outer = new Node('g', { transform: 'translate(5, 7)' });
  const inner = new Node('g', { transform: 'translate(10)' }, ['axylo-series']);
  const p = new Node('path', { d: 'M0 0L1 2', transform: 'translate(0.5 -1)' });
  svg.add(outer.add(inner.add(p)));
  assert.deepEqual(translationOf(p, svg), [15.5, 6]);
  const r = svgStrokes(new Node('div').add(svg), stroked);
  assert.deepEqual(r.strokes[0].polylines, [[15.5, 6, 16.5, 8]]);
});

test('svgStrokes concatenates chunked paths of one data-series in document order', () => {
  const svg = new Node('svg', {}, ['axylo-svg']);
  const g = new Node('g', {}, ['axylo-series']);
  g.add(new Node('path', { d: 'M0 0L1 1', 'data-series': '0' }), new Node('path', { d: 'M0 9L1 9', 'data-series': '1' }), new Node('path', { d: 'M1 1L2 2', 'data-series': '0' }));
  svg.add(g);
  const r = svgStrokes(new Node('div').add(svg), stroked);
  assert.equal(r.strokes.length, 2);
  assert.equal(r.strokes[0].series, '0');
  assert.deepEqual(r.strokes[0].polylines, [[0, 0, 1, 1], [1, 1, 2, 2]]);
  assert.deepEqual(r.strokes[1].polylines, [[0, 9, 1, 9]]);
});

// ── commit-observed readiness (wrapLineDriver) ─────────────────────────────────────────────────
const flush = () => new Promise(r => setImmediate(r));

test('wrapLineDriver: records newestX & xDomain directly on measureAndRender and patchFast', async () => {
  const base = {
    measureAndRender(state) { state.plot = {}; },
    patchFast(state) { state.plot = {}; return true; },
  };
  const w = wrapLineDriver(base);
  const st = { n: 3, x: [10, 20, 30], xDomain: [10, 30], plot: null };
  w.driver.measureAndRender(st, {}, {});
  assert.equal(w.newestX(), 30);
  assert.deepEqual(w.xDomain(), [10, 30]);
  st.x = [20, 30, 40];
  st.xDomain = [20, 40];
  assert.equal(w.driver.patchFast(st, {}, {}), true);
  assert.equal(w.newestX(), 40);
  assert.deepEqual(w.xDomain(), [20, 40]);
});

test('wrapLineDriver: waitForDomain resolves when committed and rejects with benchNotAdmitted on timeout', async () => {
  const frames = [];
  const savedRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = f => frames.push(f);
  try {
    const base = { measureAndRender(state) { state.plot = {}; } };
    const w = wrapLineDriver(base);
    const chart = { ready: Promise.resolve() };
    let settled = false;
    const p = w.waitForDomain(5, 15, chart, { frames: 3 }).then(() => { settled = true; });
    await flush();
    assert.equal(settled, false, 'not resolved before matching commit');
    w.driver.measureAndRender({ n: 2, x: [5, 15], xDomain: [5, 15], plot: null }, {}, {});
    await p;
    assert.equal(settled, true);
    let rejected = null;
    const p2 = w.waitForDomain(100, 200, chart, { frames: 2 }).catch(e => { rejected = e; });
    await flush();
    for (let i = 0; i < 3; i++) { const f = frames.splice(0); for (const cb of f) cb(); await flush(); }
    await p2;
    assert.equal(rejected?.benchNotAdmitted, true);
  } finally {
    globalThis.requestAnimationFrame = savedRaf;
  }
});

// ── platform counters ─────────────────────────────────────────────────────────────────────────
function fakeWindow() {
  const body = {};
  let cb = null;
  const queued = [];
  class MO { constructor(f) { cb = f; } observe(target, o) { assert.equal(target, body); assert.deepEqual(o, { childList: true, subtree: true }); } takeRecords() { return queued.splice(0); } disconnect() { cb = null; } }
  const Intl = { NumberFormat: function NumberFormat() {}, DateTimeFormat: function DateTimeFormat() {} };
  const getComputedStyle = () => ({});
  const sheet = { cssRules: [{ selectorText: '.a:has(.b)' }, { selectorText: '.c' }, { cssRules: [{ selectorText: 'x:has(y)' }] }] };
  const win = { Intl, getComputedStyle, MutationObserver: MO, document: { body, styleSheets: [sheet], adoptedStyleSheets: [{ cssRules: [{ selectorText: '.d' }] }] } };
  return { win, queued, original: { ...Intl, getComputedStyle } };
}

test('platform counters count constructions, style reads, mutations and stylesheet rules, then restore every global', () => {
  const { win, queued, original } = fakeWindow();
  const c = platformCounters(win);
  new win.Intl.NumberFormat('en-US'); new win.Intl.DateTimeFormat('en-US'); new win.Intl.NumberFormat();
  win.getComputedStyle({}); win.getComputedStyle({});
  queued.push({ addedNodes: [1, 2, 3] }, { addedNodes: [] });
  const stage = { getElementsByTagName: () => ({ length: 42 }) };
  const r = c.read([stage]);
  assert.deepEqual(r, { intlConstructions: 3, getComputedStyleCalls: 2, docMutationRecords: 2, connectedInsertions: 3, domNodes: 42, cssRuleCount: 5, hasSelectorCount: 2 });
  for (const v of Object.values(r)) assert.ok(Number.isInteger(v) && v >= 0);
  assert.equal(win.Intl.NumberFormat, original.NumberFormat);
  assert.equal(win.Intl.DateTimeFormat, original.DateTimeFormat);
  assert.equal(win.getComputedStyle, original.getComputedStyle);
  // After stop, calls are not counted any more.
  new win.Intl.NumberFormat();
  assert.equal(c.read([stage]).intlConstructions, 3);
});

test('platform counters are inert in timed runs: installed only on the counters probe page, before create', () => {
  const page = fs.readFileSync(path.join(BENCH, 'src/page.js'), 'utf8');
  const calls = page.match(/platformCounters\(/g) ?? [];
  assert.equal(calls.length, 1, 'one install site');
  assert.match(page, /const platform = probe === 'counters' \? platformCounters\(\) : null;/);
  const create = page.slice(page.indexOf('async function runCreate'));
  assert.ok(create.indexOf('platformCounters()') < create.indexOf("metrics('create:start')"), 'installed before create');
  assert.ok(create.indexOf('platform.read(') < create.indexOf('canvasBacking()'), 'read before any readback work');
  // The driver only runs a counters probe untimed (run.mjs records it under phase "probe").
  const run = fs.readFileSync(path.join(BENCH, 'run.mjs'), 'utf8');
  assert.match(run, /phase: 'probe', side, probe: 'counters', workload: wl/);
});

test('fixedMarginal: P1 is the fixed part and (P5 - P1) / 23 the per-chart slope for 24 charts', () => {
  assert.deepEqual(fixedMarginal({ domNodes: 100, intlConstructions: 4, label: 'x' }, { domNodes: 2400, intlConstructions: 4 }, 24), {
    domNodes: { fixed: 100, marginal: 100 }, intlConstructions: { fixed: 4, marginal: 0 },
  });
  assert.throws(() => fixedMarginal({}, {}, 1));
});

// ── E2 holdouts ───────────────────────────────────────────────────────────────────────────────
test('holdout fixtures have the specified sizes and are deterministic', () => {
  const [s] = workloadData('first', { kind: 'sankey' });
  assert.equal(s.labels.length, 40); assert.equal(s.value.length, 80);
  for (let i = 0; i < 80; i++) assert.ok(Math.floor(s.target[i] / 8) === Math.floor(s.source[i] / 8) + 1, 'links go to the next layer (acyclic)');
  const [c] = workloadData('first', { kind: 'chord' });
  assert.equal(c.groups, 12); assert.equal(c.matrix.length, 144);
  const [g] = workloadData('first', { kind: 'graph' });
  assert.equal(g.nodes, 2000); assert.equal(g.source.length, 4000);
  for (let i = 0; i < 4000; i++) assert.notEqual(g.source[i], g.target[i]);
  const [p] = workloadData('first', { kind: 'parallel' });
  assert.equal(p.dims.length, 8); for (const d of p.dims) assert.equal(d.length, 10000);
  const mixed = workloadData('first', { kind: 'mixed' });
  assert.deepEqual(mixed.map(f => f.kind), ['line', 'radar', 'sankey', 'treemap', 'parallel']);
  assert.deepEqual(MIXED_DASHBOARD, ['line', 'radar', 'sankey', 'treemap', 'parallel']);
  for (const kind of holdoutKinds) assert.equal(checksum(workloadData('first', { kind })), checksum(workloadData('first', { kind })));
  assert.notEqual(checksum(workloadData('first', { kind: 'sankey' })), checksum(workloadData('first', { kind: 'chord' })));
});

test('holdouts map to the vNext option shapes and are Axylo-only W-first workloads', () => {
  const [s] = workloadData('first', { kind: 'sankey' });
  const so = vnextOptions('sankey', s);
  assert.equal(so.nodes.length, 40); assert.equal(so.links.length, 80); assert.equal(so.links[0].value, s.value[0]);
  const co = vnextOptions('chord', workloadData('first', { kind: 'chord' })[0]);
  assert.equal(co.matrix.length, 12); assert.ok(co.matrix.every(r => r.length === 12));
  const go = vnextOptions('graph', workloadData('first', { kind: 'graph' })[0]);
  assert.equal(go.nodes.length, 2000); assert.equal(go.edges.length, 4000);
  const po = vnextOptions('parallel', workloadData('first', { kind: 'parallel' })[0]);
  assert.equal(po.dimensions.length, 8);
  const mixed = workloadData('first', { kind: 'mixed' });
  assert.ok(Array.isArray(vnextOptions('radar', mixed[1]).series));
  assert.ok(Array.isArray(vnextOptions('treemap', mixed[3]).data.children));
  assert.deepEqual(multiParams('first', { kind: 'graph' }), { kind: 'graph' });
  assert.throws(() => multiParams('stream', { kind: 'graph' }));
  assert.deepEqual(kindAvailability('Axylo', 'first', { kind: 'mixed' }), { ok: true });
  assert.equal(kindAvailability('uPlot', 'first', { kind: 'sankey' }).ok, false);
});

// ── release-byte parity ───────────────────────────────────────────────────────────────────────
test('bench/build.mjs release copy is byte-identical to packages/axylo/dist/axylo.iife.min.js', { skip: !fs.existsSync(path.join(REPO, 'packages/axylo/dist/axylo.iife.min.js')) && 'no dist build in this checkout' }, async () => {
  const { build } = await import('../build.mjs');
  const scratch = process.env.TMPDIR ?? path.join(REPO, '.prism-cache/tmp');
  const out = path.join(scratch, `k0-artifact-${process.pid}-${Date.now()}`);
  try {
    const m = await build({ source: REPO, out });
    assert.equal(m.source.distComparison, 'identical');
    assert.match(m.source.shippedOptions, /^identical/);
    // The tree.ts module that vnextTreeProdPlugin rewrites is still recorded as a compiled input.
    const manifest = JSON.stringify(m);
    assert.ok(manifest.includes('hierarchy/tree.ts'), 'tree.ts appears among the recorded inputs');
    for (const kind of ['line', 'donut', 'scatter', 'bar', 'area', 'histogram']) assert.ok(m.files[`axylo-esm/${kind}.js`]?.bytes > 0, `axylo-esm/${kind}.js built`);
    assert.ok(m.files['adapters/axylo-esm.js'], 'the axylo-esm adapter is in the artifact');
  } finally {
    // Artifacts are sealed read-only by build(); unseal this scratch copy before removing it.
    const unseal = dir => { if (!fs.existsSync(dir)) return; fs.chmodSync(dir, 0o755); for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) unseal(p); else fs.chmodSync(p, 0o644); } };
    unseal(out);
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('scripts/size.mjs rebuilds the per-module breakdown with the release plugins of the packed build', () => {
  const size = fs.readFileSync(path.join(REPO, 'scripts/size.mjs'), 'utf8');
  const build = fs.readFileSync(path.join(REPO, 'scripts/build.mjs'), 'utf8');
  // The packed axylo.iife.min.js and prod ESM use stylesheetPlugin + vnextTreeProdPlugin; the breakdown must too.
  assert.match(build, /plugins: \[stylesheetPlugin\(minified\), vnextTreeProdPlugin\(\)\]/);
  assert.match(size, /define: PRODUCTION, plugins: \[stylesheetPlugin\(minified\), vnextTreeProdPlugin\(\)\]/);
});
