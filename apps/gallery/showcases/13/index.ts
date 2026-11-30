// Wind Cooperative (energy). Two pages crossfiltered by `site` and `direction`: the wind resource (rose +
// power curve, with legends) and production (daily calendar + forecast-vs-actual dumbbell per turbine).
import { calendar, dumbbell, polarBar, scatter, tooltip, type ShellChartBase } from 'axylo';
import { legend } from 'axylo/features/chrome';
import { createSyncGroup } from 'axylo/sync';
import { disposer, el, filterBar, filterRow, fmt, grid, kpiStrip, panel, remountOnFilter, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { dailyActivity } from '../../data/datasets.ts';
import { rng, round } from '../../data/rng.ts';

type Chart = ShellChartBase<never, unknown>;
const cast = (c: unknown): Chart => c as Chart;
const pointField = (detail: unknown, key: string): string | null => {
  const p = detail && typeof detail === 'object' ? (detail as { point?: unknown }).point : undefined;
  const v = p && typeof p === 'object' ? (p as Record<string, unknown>)[key] : undefined;
  return typeof v === 'string' ? v : null;
};

const SITES = [{ value: 'ridge', label: 'Ridge farm' }, { value: 'coast', label: 'Coastal farm' }] as const;
const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const TURBINES: Readonly<Record<string, readonly string[]>> = { ridge: ['R-01', 'R-02', 'R-03', 'R-04'], coast: ['C-01', 'C-02', 'C-03'] };
const siteIds = (ctx: PageContext): readonly string[] => (ctx.filter.site && TURBINES[ctx.filter.site] ? [ctx.filter.site] : SITES.map(s => s.value));
const filters = (ctx: PageContext) => filterRow(filterBar(ctx, 'site', 'Site', SITES), filterBar(ctx, 'direction', 'Wind from', DIRS.map(x => ({ value: x, label: x }))));

/** Hours per year by sector for one site; the coast is westerly-dominated, the ridge south-westerly. */
function rose(site: string): number[] {
  const next = rng(site === 'coast' ? 1313 : 1314);
  const peak = site === 'coast' ? 6 : 5;
  return DIRS.map((_, i) => Math.round(400 + 900 * Math.max(0, Math.cos(((i - peak) * Math.PI) / 4)) + next() * 120));
}

/** Power curve samples: cut-in 3 m/s, rated 3.6 MW at 13 m/s, with scatter from turbulence. */
function curve(site: string, n: number, dirIndex: number) {
  const next = rng(1320 + (site === 'coast' ? 1 : 0) + dirIndex * 7);
  const x = new Float64Array(n), y = new Float64Array(n);
  const mean = site === 'coast' ? 8.5 : 7.4;
  for (let i = 0; i < n; i++) {
    const v = Math.max(0, mean + (next() + next() + next() - 1.5) * 5);
    x[i] = round(v, 2);
    const ideal = v < 3 ? 0 : v >= 13 ? 3.6 : 3.6 * ((v - 3) / 10) ** 2.2;
    y[i] = round(Math.max(0, Math.min(3.6, ideal + (next() - 0.5) * 0.35)), 2);
  }
  return { x, y };
}

function resourcePage(ctx: PageContext): () => void {
  const d = disposer();
  const sites = siteIds(ctx);
  const dir = DIRS.indexOf(ctx.filter.direction ?? '');
  const roseCard = panel('Wind rose', 'Hours per year by sector · select a sector to filter the power curve', 'tall');
  const curveCard = panel('Power curve', `MW vs hub-height wind speed (m/s) · ${dir >= 0 ? `from ${DIRS[dir]}` : 'all directions'}`, 'tall');
  const rp = polarBar(roseCard.host, {
    label: 'Wind rose (hours per year)', categories: DIRS,
    series: sites.map(s => ({ name: SITES.find(x => x.value === s)!.label, values: rose(s) })),
  }, { features: [tooltip(), legend()] });
  const sc = scatter(curveCard.host, {
    label: 'Power curve (MW by m/s)',
    series: sites.map(s => ({ name: SITES.find(x => x.value === s)!.label, ...curve(s, dir >= 0 ? 160 : 480, Math.max(dir, 0)) })),
  }, { features: [tooltip(), legend()] });
  d.add(rp); d.add(sc);
  const sync = createSyncGroup();
  sync.add(cast(rp)); sync.add(cast(sc));
  d.add(() => sync.destroy());
  rp.on('select', det => { const c = pointField(det, 'categoryName'); if (c) ctx.setFilter('direction', c === ctx.filter.direction ? null : c); });
  sc.on('select', det => { curveCard.status.textContent = det ? `Sample: ${sc.readout()?.text ?? ''}` : ''; });
  roseCard.status.textContent = dir >= 0 ? `Filtered to wind from ${DIRS[dir]}` : 'No direction filter';
  const capacity = sites.reduce((s, x) => s + TURBINES[x]!.length * 3.6, 0);
  const kpis = kpiStrip([{ label: 'Installed', value: `${fmt.num.format(capacity)} MW` }, { label: 'Turbines', value: String(sites.reduce((s, x) => s + TURBINES[x]!.length, 0)) }, { label: 'Rated speed', value: '13 m/s' }]);
  ctx.root.append(filters(ctx), kpis.root, grid(2, roseCard.root, curveCard.root));
  return d.run;
}

function productionPage(ctx: PageContext): () => void {
  const d = disposer();
  const sites = siteIds(ctx);
  const turbines = sites.flatMap(s => TURBINES[s]!);
  const dir = DIRS.indexOf(ctx.filter.direction ?? '');
  const days = panel('Daily energy', `MWh per day across ${turbines.length} turbines · June–August`);
  const versus = panel('Forecast vs actual', 'August MWh per turbine · select a turbine to read the gap');
  const cal = calendar(days.host, { label: 'Daily energy (MWh)', entries: dailyActivity(92, Math.round(turbines.length * 24), 1330 + sites.length + Math.max(dir, 0)) }, { features: [tooltip(), legend()] });
  const next = rng(1340 + sites.length);
  const forecast = turbines.map(() => Math.round(720 + next() * 180));
  const actual = forecast.map(f => Math.round(f * (0.82 + next() * 0.3)));
  const db = dumbbell(versus.host, { label: 'Forecast vs actual (MWh)', categories: turbines, start: forecast, end: actual }, { features: [tooltip(), legend()] });
  d.add(cal); d.add(db);
  const sync = createSyncGroup();
  sync.add(cast(cal)); sync.add(cast(db));
  d.add(() => sync.destroy());
  cal.on('select', det => { days.status.textContent = det ? `${pointField(det, 'date') ?? ''}: ${cal.readout()?.text ?? ''}` : ''; });
  db.on('select', det => {
    const cat = pointField(det, 'category');
    const i = cat ? turbines.indexOf(cat) : -1;
    versus.status.textContent = i >= 0 ? `${cat}: ${fmt.pct.format(actual[i]! / forecast[i]! - 1)} vs forecast` : '';
    // A ridge turbine selects the ridge site: the dumbbell crossfilters both pages.
    const site = cat?.startsWith('R-') ? 'ridge' : cat?.startsWith('C-') ? 'coast' : null;
    if (site && site !== ctx.filter.site) ctx.setFilter('site', site);
  });
  const sumA = actual.reduce((s, v) => s + v, 0), sumF = forecast.reduce((s, v) => s + v, 0);
  const kpis = kpiStrip([{ label: 'August actual', value: `${fmt.int.format(sumA)} MWh` }, { label: 'vs forecast', value: fmt.pct.format(sumA / sumF - 1), trend: sumA >= sumF ? 'up' : 'down', delta: 'Portfolio' }]);
  ctx.root.append(filters(ctx), kpis.root, grid(2, days.root, versus.root), el('p', 'g-note', 'The direction filter reseeds the calendar to the days that wind sector dominated.'));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '13',
  title: 'Wind Cooperative',
  lede: 'A community-owned cooperative with two wind farms: the resource, the power curve and what the turbines actually produced.',
  pages: [
    { id: 'resource', title: 'Wind resource', summary: 'Select a sector in the wind rose to filter the power curve to winds from that direction; legends toggle sites.', render: ctx => remountOnFilter(ctx, resourcePage) },
    { id: 'production', title: 'Production', summary: 'Daily energy and forecast-vs-actual per turbine; selecting a turbine filters to its site.', render: ctx => remountOnFilter(ctx, productionPage) },
  ],
};
export default showcase;
