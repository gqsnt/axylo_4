// Food Laboratory (lab). Page 1: a brushable scatter of moisture vs water activity drives a histogram of the
// brushed batches' microbial counts, filtered by a shared `line` key (production line). Page 2: a dendrogram of
// product families beside a parallel-coordinates sensory panel for the same products.
import { dendrogram, histogram, parallel, scatter, tooltip, type ShellChartBase } from 'axylo';
import { brush } from 'axylo/features/brush';
import { createSyncGroup } from 'axylo/sync';
import { actionButton, disposer, filterBar, filterRow, fmt, grid, kpiStrip, panel, remountOnFilter, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { hierarchy, normalSample, values } from '../../data/datasets.ts';

type Chart = ShellChartBase<never, unknown>;
const cast = (c: unknown): Chart => c as Chart;

const LINES = [{ value: 'dairy', label: 'Dairy' }, { value: 'bakery', label: 'Bakery' }, { value: 'snacks', label: 'Snacks' }];
const N = 120;
// Each line has its own moisture regime; water activity tracks moisture, so the scatter shows a clear trend.
const samples = (line: number) => {
  const moisture = normalSample(N, 18 + line * 9, 3, 261 + line);
  const noise = normalSample(N, 0, 0.02, 271 + line);
  const aw = Float64Array.from(moisture, (m, i) => Math.round((0.35 + m * 0.012 + noise[i]!) * 1000) / 1000);
  const cfu = Float64Array.from(aw, (a, i) => Math.round(Math.max(0, (a - 0.5) * 900 + noise[i]! * 4000 + 120)));
  return { moisture, aw, cfu };
};
const ALL = [0, 1, 2].map(samples);
const pickLines = (ctx: PageContext) => LINES.map((l, i) => ({ ...l, i })).filter(l => !ctx.filter.line || l.value === ctx.filter.line);

function stabilityPage(ctx: PageContext): () => void {
  const d = disposer();
  const lines = pickLines(ctx);
  const sc = panel('Moisture vs water activity', 'One point per batch · brush a region to inspect its microbial counts', 'tall');
  const hi = panel('Total plate count', 'CFU/g for the brushed batches (all batches when nothing is brushed)');
  const allCfu = Float64Array.from(lines.flatMap(l => Array.from(ALL[l.i]!.cfu)));
  const kpis = kpiStrip([
    { label: 'Batches', value: fmt.int.format(allCfu.length) },
    { label: 'Over 500 CFU/g', value: fmt.int.format(allCfu.filter(v => v > 500).length), trend: 'down', delta: 'Release hold' },
  ]);
  const sync = createSyncGroup();
  d.add(() => sync.destroy());
  let hist: Chart | null = null;
  const mountHist = (cfu: Float64Array, note: string) => {
    if (hist) { sync.remove(hist); hist.destroy(); }
    hist = cast(histogram(hi.host, { label: 'Total plate count (CFU/g)', values: cfu }, { features: [tooltip()] }));
    sync.add(hist);
    hi.status.textContent = note;
  };
  const s = scatter(sc.host, {
    label: 'Moisture (%) vs water activity',
    series: lines.map(l => ({ name: l.label, x: ALL[l.i]!.moisture, y: ALL[l.i]!.aw })),
  }, {
    features: [tooltip(), brush({ mode: 'select', onChange: r => {
      if (!r?.x) { mountHist(allCfu, `${fmt.int.format(allCfu.length)} batches`); return; }
      const [x0, x1] = r.x;
      const [y0, y1] = r.y ?? [-Infinity, Infinity];
      const kept: number[] = [];
      for (const l of lines) { const a = ALL[l.i]!; for (let i = 0; i < N; i++) if (a.moisture[i]! >= x0 && a.moisture[i]! <= x1 && a.aw[i]! >= y0 && a.aw[i]! <= y1) kept.push(a.cfu[i]!); }
      mountHist(Float64Array.from(kept), `${kept.length} batches with moisture ${fmt.num.format(x0)}–${fmt.num.format(x1)}%`);
    } })],
  });
  d.add(s);
  sync.add(cast(s));
  mountHist(allCfu, `${fmt.int.format(allCfu.length)} batches`);
  d.add(() => { hist?.destroy(); hist = null; });
  sc.actions.append(actionButton('Clear brush', () => s.brush.clear()));
  ctx.root.append(filterRow(filterBar(ctx, 'line', 'Production line', LINES)), kpis.root, grid(2, sc.root, hi.root));
  return d.run;
}

const FAMILIES = [['Dairy', ['Yoghurt', 'Kefir', 'Cheese']], ['Bakery', ['Sourdough', 'Rye', 'Brioche']], ['Snacks', ['Crackers', 'Granola']]] as const;

function sensoryPage(ctx: PageContext): () => void {
  const d = disposer();
  const keep = pickLines(ctx).map(l => l.label);
  const groups = FAMILIES.filter(([g]) => keep.includes(g));
  const den = panel('Product families', 'Clustered by recipe base');
  const par = panel('Sensory panel scores', 'Mean of 12 trained panellists, 1–9 scale', 'tall');
  const products = groups.flatMap(([, ps]) => [...ps]);
  const sync = createSyncGroup();
  d.add(() => sync.destroy());
  const a = cast(dendrogram(den.host, { label: 'Product families', data: hierarchy('Portfolio', groups, 280) }, { features: [tooltip()] }));
  const dims = ['Sweetness', 'Acidity', 'Texture', 'Aroma', 'Overall'].map((label, k) => ({ label, values: values(products.length, 3, 9, 290 + k) }));
  const b = cast(parallel(par.host, { label: 'Sensory panel scores', names: products, dimensions: dims }, { features: [tooltip()] }));
  for (const c of [a, b]) { d.add(c); sync.add(c); }
  b.on('focus', () => { par.status.textContent = b.readout()?.text ?? ''; });
  ctx.root.append(filterRow(filterBar(ctx, 'line', 'Production line', LINES)), grid(2, den.root, par.root));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '26',
  title: 'Food Laboratory',
  lede: 'Shelf-stability screening and sensory scoring across three production lines.',
  pages: [
    { id: 'stability', title: 'Shelf stability', summary: 'Brush the scatter; the histogram recounts plate counts for just those batches.', render: ctx => remountOnFilter(ctx, stabilityPage) },
    { id: 'sensory', title: 'Sensory panel', summary: 'Product families beside their panel scores; the line filter narrows both.', render: ctx => remountOnFilter(ctx, sensoryPage) },
  ],
};
export default showcase;
