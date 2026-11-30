// Building Performance (real estate). Two pages: a portfolio view where selecting a building bubble crossfilters
// its bullet and radar profile, and a meter view where two hourly lines share a synced crosshair.
import { bubble, bullet, line, radar, tooltip, type ShellChartBase } from 'axylo';
import { crosshair } from 'axylo/features/crosshair';
import { createSyncGroup } from 'axylo/sync';
import { disposer, el, filterBar, filterRow, fmt, grid, kpiStrip, panel, remountOnFilter, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { rng, round } from '../../data/rng.ts';

type Chart = ShellChartBase<never, unknown>;
const cast = (c: unknown): Chart => c as Chart;
const pointIndex = (detail: unknown): number | null => {
  const p = detail && typeof detail === 'object' ? (detail as { point?: unknown }).point : undefined;
  const v = p && typeof p === 'object' ? (p as Record<string, unknown>).pointIndex : undefined;
  return typeof v === 'number' ? v : null;
};

interface Building { readonly id: string; readonly name: string; readonly area: number; readonly eui: number; readonly occupancy: number; readonly target: number; readonly scores: readonly number[] }
const AXES = ['Energy', 'Water', 'Comfort', 'Air quality', 'Maintenance'];
// Area in thousand m², EUI in kWh/m²/yr, occupancy in %. Targets follow the portfolio's 2030 pathway.
const BUILDINGS: readonly Building[] = (() => {
  const next = rng(1111);
  const names = ['Harbour Tower', 'Elm Street Offices', 'Riverside Lab', 'North Retail Park', 'Civic Plaza', 'Station Hub', 'Maple Court'];
  return names.map((name, i) => ({
    id: `b${i + 1}`, name,
    area: round(8 + next() * 40, 1),
    eui: Math.round(110 + next() * 140),
    occupancy: Math.round(55 + next() * 40),
    target: 150,
    scores: AXES.map(() => Math.round(45 + next() * 50)),
  }));
})();

const pick = (ctx: PageContext): Building | undefined => BUILDINGS.find(b => b.id === ctx.filter.building);
const buildingBar = (ctx: PageContext) => filterRow(filterBar(ctx, 'building', 'Building', BUILDINGS.map(b => ({ value: b.id, label: b.name }))));

function portfolioPage(ctx: PageContext): () => void {
  const d = disposer();
  const chosen = pick(ctx);
  const scatterCard = panel('Energy intensity vs floor area', 'Bubble size = occupancy · select a building to profile it', 'tall');
  const targetCard = panel('Energy use intensity vs 2030 target', chosen ? chosen.name : 'Portfolio floor-area-weighted average');
  const profileCard = panel('Performance profile', chosen ? `${chosen.name} vs portfolio median` : 'Portfolio median score (0–100)');
  const others = BUILDINGS.filter(b => b !== chosen);
  const series = [{ name: 'Portfolio', x: others.map(b => b.area), y: others.map(b => b.eui), size: others.map(b => b.occupancy) }];
  if (chosen) series.push({ name: chosen.name, x: [chosen.area], y: [chosen.eui], size: [chosen.occupancy] });
  const bub = bubble(scatterCard.host, { label: 'EUI (kWh/m²/yr) by floor area (k m²)', series }, { features: [tooltip(), crosshair()] });
  const totalArea = BUILDINGS.reduce((s, b) => s + b.area, 0);
  const weighted = Math.round(BUILDINGS.reduce((s, b) => s + b.eui * b.area, 0) / totalArea);
  const value = chosen ? chosen.eui : weighted;
  const bl = bullet(targetCard.host, { label: 'EUI (kWh/m²/yr), lower is better', value, target: 150, ranges: [120, 180, 260] }, { features: [tooltip()] });
  const median = AXES.map((_, k) => { const s = BUILDINGS.map(b => b.scores[k]!).sort((a, b) => a - b); return s[Math.floor(s.length / 2)]!; });
  const rad = radar(profileCard.host, { label: 'Performance scores', axes: AXES, series: chosen ? [{ name: chosen.name, values: [...chosen.scores] }, { name: 'Portfolio median', values: median }] : [{ name: 'Portfolio median', values: median }] }, { features: [tooltip()] });
  d.add(bub); d.add(bl); d.add(rad);
  const sync = createSyncGroup();
  for (const c of [bub, bl, rad]) sync.add(cast(c));
  d.add(() => sync.destroy());
  bub.on('select', det => {
    const series0 = det && typeof det === 'object' ? (det as { point?: { seriesIndex?: number } }).point?.seriesIndex : undefined;
    const i = pointIndex(det);
    if (i === null) return;
    // Series 1 is the highlighted building itself; selecting it again clears the filter.
    if (series0 === 1) { ctx.setFilter('building', null); return; }
    const b = others[i];
    if (b) ctx.setFilter('building', b.id);
  });
  targetCard.status.textContent = `${fmt.int.format(value)} kWh/m² · ${value <= 150 ? 'on' : 'above'} the 150 kWh/m² pathway`;
  const kpis = kpiStrip([
    { label: 'Buildings', value: String(BUILDINGS.length) },
    { label: 'Floor area', value: `${fmt.num.format(totalArea)}k m²` },
    { label: 'Weighted EUI', value: `${weighted} kWh/m²`, delta: weighted > 150 ? 'Above pathway' : 'On pathway', trend: weighted > 150 ? 'down' : 'up' },
  ]);
  ctx.root.append(buildingBar(ctx), kpis.root, grid(1, scatterCard.root), grid(2, targetCard.root, profileCard.root));
  return d.run;
}

const HOURS = 7 * 24;
const hourLabel = (h: number): string => `${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][Math.floor(h / 24) % 7]} ${String(Math.round(h) % 24).padStart(2, '0')}:00`;

function metersPage(ctx: PageContext): () => void {
  const d = disposer();
  const chosen = pick(ctx);
  const scale = chosen ? chosen.area / 25 : BUILDINGS.length;
  const next = rng(1121 + (chosen ? BUILDINGS.indexOf(chosen) : 0));
  const x = new Float64Array(HOURS);
  const elec = new Float64Array(HOURS), hvac = new Float64Array(HOURS), indoor = new Float64Array(HOURS), outdoor = new Float64Array(HOURS);
  for (let i = 0; i < HOURS; i++) {
    x[i] = i;
    const h = i % 24, weekday = Math.floor(i / 24) < 5;
    const occupied = weekday && h >= 7 && h <= 19;
    outdoor[i] = round(14 + 8 * Math.sin((2 * Math.PI * (h - 9)) / 24) + next(), 1);
    hvac[i] = round(scale * (occupied ? 120 + 6 * Math.max(0, outdoor[i]! - 18) : 35) + next() * 10, 1);
    elec[i] = round(hvac[i]! + scale * (occupied ? 150 : 50) + next() * 15, 1);
    indoor[i] = round(occupied ? 21.5 + next() * 0.8 : 18 + next() * 1.5, 1);
  }
  const power = panel('Electricity demand', `kW by hour · ${chosen?.name ?? 'whole portfolio'} · hover to compare with temperature`, 'tall');
  const temp = panel('Temperatures', '°C indoor vs outdoor · crosshair shared with demand');
  const opts = { xAxis: { label: 'Hour', format: hourLabel } };
  const a = line(power.host, { label: 'Electricity demand (kW)', data: { x, series: [{ name: 'Total', values: elec }, { name: 'HVAC', values: hvac }] }, ...opts, yAxis: { label: 'kW' } }, { features: [tooltip(), crosshair()] });
  const b = line(temp.host, { label: 'Temperatures (°C)', data: { x, series: [{ name: 'Indoor', values: indoor }, { name: 'Outdoor', values: outdoor }] }, ...opts, yAxis: { label: '°C' } }, { features: [tooltip(), crosshair()] });
  d.add(a); d.add(b);
  const sync = createSyncGroup();
  sync.add(cast(a)); sync.add(cast(b));
  d.add(() => sync.destroy());
  a.on('select', det => { power.status.textContent = det ? `Pinned ${a.readout()?.text ?? ''}` : ''; });
  b.on('select', det => { temp.status.textContent = det ? `Pinned ${b.readout()?.text ?? ''}` : ''; });
  const peak = elec.reduce((m, v) => Math.max(m, v), 0);
  const kpis = kpiStrip([{ label: 'Peak demand', value: `${fmt.int.format(peak)} kW` }, { label: 'Weekly energy', value: `${fmt.int.format(elec.reduce((s, v) => s + v, 0) / 1000)} MWh` }]);
  ctx.root.append(buildingBar(ctx), kpis.root, grid(1, power.root), grid(1, temp.root), el('p', 'g-note', 'Occupied hours are 07:00–19:00 on weekdays; HVAC load rises with outdoor temperature above 18 °C.'));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '11',
  title: 'Building Performance',
  lede: 'Energy intensity, targets and comfort across a seven-building office and retail portfolio. Select a building anywhere to focus every chart on it.',
  pages: [
    { id: 'portfolio', title: 'Portfolio', summary: 'Select a bubble to crossfilter the target bullet and the radar profile; select it again to clear.', render: ctx => remountOnFilter(ctx, portfolioPage) },
    { id: 'meters', title: 'Meters', summary: 'Hourly demand and temperatures for one week, with a crosshair shared across both charts.', render: ctx => remountOnFilter(ctx, metersPage) },
  ],
};
export default showcase;
