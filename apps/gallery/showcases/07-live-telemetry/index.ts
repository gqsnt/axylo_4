// Tier 3 · Medium. A live API latency feed (stream + pause), a compact sparkline KPI strip and an error-budget gauge;
// the breakdown page links latency and errors with a sync group so zoom and crosshair move together.
import { area, bar, compact, gauge, line, stream, tooltip, zoom } from 'axylo';
import { crosshair } from 'axylo/features/crosshair';
import { legend } from 'axylo/features/chrome';
import { createSyncGroup } from 'axylo/sync';
import { actionButton, disposer, el, grid, panel, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';

// A fixed virtual clock: sample n is minute n; values are a deterministic wave, never wall time.
const p50At = (n: number): number => Math.round(42 + 6 * Math.sin(n / 7) + 3 * Math.sin(n / 2.3));
const p99At = (n: number): number => Math.round(180 + 40 * Math.sin(n / 9) + 25 * Math.sin(n / 3.1) + (n % 37 === 0 ? 90 : 0));
const minute = (v: number): string => `${String(Math.floor(v / 60) % 24).padStart(2, '0')}:${String(Math.round(v) % 60).padStart(2, '0')}`;
const SEED = 60;

function kpi(label: string, value: string): { root: HTMLElement; spark: HTMLElement } {
  const spark = el('div', 'g-compact');
  const root = el('div', 'g-kpi', el('p', 'g-kpi-label', label), el('p', 'g-kpi-value', value), spark);
  return { root, spark };
}

function live(ctx: PageContext): () => void {
  const d = disposer();
  const feed = panel('Gateway latency, live', 'p50 and p99 in ms · one sample per tick', 'tall');
  const budget = panel('Error budget remaining', '30-day SLO 99.9%');
  const x = Array.from({ length: SEED }, (_, i) => i);
  const chart = line(feed.host, { label: 'Gateway latency (ms)', data: { x, series: [{ name: 'p50', values: x.map(p50At) }, { name: 'p99', values: x.map(p99At) }] }, xFormat: minute, yFormat: (v: number) => `${v} ms` }, {
    features: [tooltip(), crosshair(), legend(), stream({ keep: 120 })],
  });
  d.add(chart);
  const g = gauge(budget.host, { label: 'Error budget remaining (%)', value: 64, min: 0, max: 100, target: 25, zones: [{ from: 0, to: 25, label: 'Freeze' }, { from: 25, to: 50, label: 'Caution' }, { from: 50, to: 100, label: 'Healthy' }] }, { features: [tooltip()] });
  d.add(g);
  const rps = kpi('Requests / s', '12.4k');
  const err = kpi('5xx rate', '0.08%');
  const sat = kpi('CPU saturation', '61%');
  const pods = kpi('Healthy pods', '48 / 48');
  for (const [k, values, kind] of [[rps, [11.2, 11.8, 12.1, 11.6, 12.9, 13.4, 12.2, 12.4], 'area'], [err, [0.05, 0.06, 0.12, 0.09, 0.07, 0.08, 0.1, 0.08], 'bar'], [sat, [55, 58, 63, 66, 61, 59, 62, 61], 'line'], [pods, [46, 47, 48, 48, 48, 47, 48, 48], 'line']] as const) {
    d.add(compact(k.spark, { values, kind, label: `${k.root.firstChild?.textContent ?? ''} trend`, height: 32 }));
  }
  let n = SEED;
  let paused = false;
  const tick = () => {
    if (paused) return;
    const t = n++;
    chart.stream.append(t, p50At(t), p99At(t));
    feed.status.textContent = `Latest ${minute(t)} · p50 ${p50At(t)} ms · p99 ${p99At(t)} ms`;
  };
  const timer = setInterval(tick, 1000);
  d.add(() => clearInterval(timer));
  const pause = actionButton('Pause', () => { paused = !paused; pause.textContent = paused ? 'Resume' : 'Pause'; pause.setAttribute('aria-pressed', String(paused)); }, false);
  feed.actions.append(pause);
  const strip = el('div', 'g-kpis', rps.root, err.root, sat.root, pods.root);
  ctx.root.append(strip, grid(2, feed.root, budget.root));
  return d.run;
}

function breakdown(ctx: PageContext): () => void {
  const d = disposer();
  const lat = panel('Latency by service', 'p95 ms, last 6 hours · drag to zoom', 'tall');
  const rate = panel('5xx errors per minute', 'Synced with the latency chart: zoom and crosshair move together');
  const errs = panel('Errors by status class', 'Last 6 hours');
  const top = panel('Slowest endpoints', 'p95 ms');
  const x = Array.from({ length: 72 }, (_, i) => i * 5);
  const wave = (base: number, amp: number, k: number) => x.map((_, i) => Math.round(base + amp * Math.sin(i / k) + (i > 40 && i < 48 ? amp * 1.6 : 0)));
  const sync = createSyncGroup();
  d.add(() => sync.destroy());
  const a = area(lat.host, { label: 'p95 latency by service (ms)', data: { x, series: [{ name: 'auth', values: wave(40, 8, 6) }, { name: 'orders', values: wave(85, 20, 8) }, { name: 'search', values: wave(120, 25, 5) }] }, xAxis: { format: minute } }, { features: [tooltip(), crosshair(), zoom(), legend()] });
  const e = bar(errs.host, { label: 'Errors by status class', categories: ['4xx', '5xx', 'Timeout', 'Rate-limited'], series: [{ name: 'Last 6 h', values: [1840, 212, 96, 430] }] }, { features: [tooltip()] });
  const t = bar(top.host, { label: 'Slowest endpoints (p95 ms)', categories: ['POST /checkout', 'GET /search', 'GET /orders', 'POST /login', 'GET /cart'], series: [{ name: 'p95', values: [412, 288, 190, 120, 95] }] }, { features: [tooltip()] });
  const r = line(rate.host, { label: '5xx errors per minute', data: { x, series: [{ name: '5xx', values: x.map((_, i) => (i > 40 && i < 48 ? 14 + (i % 3) : 2 + (i % 4))) }] }, xFormat: minute }, { features: [tooltip(), crosshair(), zoom()] });
  d.add(a); d.add(r); d.add(e); d.add(t);
  sync.add(a); sync.add(r);
  lat.actions.append(actionButton('Reset zoom', () => { a.zoom.reset(); r.zoom.reset(); }));
  ctx.root.append(grid(1, lat.root), grid(1, rate.root), grid(2, errs.root, top.root), el('p', 'g-note', 'The spike from 03:20 to 04:00 lines up with the search index rebuild.'));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '07',
  title: 'Live API & Infrastructure Telemetry',
  lede: 'An on-call engineer’s screen: live latency, the error budget, and where the slow requests are.',
  pages: [
    { id: 'live', title: 'Live feed', summary: 'Latency streams in once a second; pause to inspect any sample.', render: live },
    { id: 'breakdown', title: 'Latency & errors', summary: 'Zoom into the search spike; the crosshair follows across series.', render: breakdown },
  ],
};
export default showcase;
