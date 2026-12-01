// Zillow research view: the Home Value Index for a selected state, a ranked bar of median sale price by state that
// also selects the state, and metro appreciation. Clicking a bar and the state selector write the same `region` URL filter.
import './style.css';
import { bar, line, tooltip, zoom } from 'axylo';
import { actionButton, disposer, el, panel, remountOnFilter, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';

// Median sale price, USD thousands, highest first so the bar list reads as a ranking.
const REGIONS = [
  { id: 'CA', name: 'California', median: 785 }, { id: 'WA', name: 'Washington', median: 598 }, { id: 'MA', name: 'Massachusetts', median: 572 },
  { id: 'CO', name: 'Colorado', median: 541 }, { id: 'NY', name: 'New York', median: 468 }, { id: 'AZ', name: 'Arizona', median: 427 },
  { id: 'FL', name: 'Florida', median: 398 }, { id: 'TX', name: 'Texas', median: 336 }, { id: 'GA', name: 'Georgia', median: 329 },
  { id: 'OH', name: 'Ohio', median: 228 },
] as const;
// Months since Jan 2016, ten years of monthly index points.
const X = Array.from({ length: 120 }, (_, i) => i);
const when = (v: number): string => `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Math.round(v) % 12]} ${2016 + Math.floor(Math.round(v) / 12)}`;
const zhvi = (base: number, i: number): number => Math.round(base * (0.72 + 0.0021 * i + (i > 50 && i < 78 ? 0.0062 * (i - 50) : i >= 78 ? 0.17 - 0.0006 * (i - 78) : 0) + 0.008 * Math.sin(i / 2)) * 1000);
const usdK = (v: number): string => `$${Math.round(v / 1000)}K`;

function homes(ctx: PageContext): () => void {
  ctx.root.classList.add('sc-23');
  return remountOnFilter(ctx, inner => {
    const d = disposer();
    const region = REGIONS.find(r => r.id === inner.filter.region);
    const name = region?.name ?? 'United States';
    const base = region?.median ?? 342;
    const select = el('select', 'sc23-select');
    select.setAttribute('aria-label', 'State');
    for (const r of [{ id: '', name: 'United States' }, ...REGIONS]) {
      const o = el('option', '', r.name);
      o.value = r.id;
      o.selected = r.id === (region?.id ?? '');
      select.append(o);
    }
    select.addEventListener('change', () => inner.setFilter('region', select.value || null));
    const trend = panel(`Zillow Home Value Index · ${name}`, 'Typical home value, smoothed, seasonally adjusted · drag to zoom', 'tall');
    const map = panel('Median sale price by state', 'Oct 2026 · USD thousands · click a state', 'tall');
    const metro = panel('Metro appreciation', 'Year-over-year change in home value, %');
    const l = line(trend.host, { label: `Home Value Index, ${name} (USD)`, data: { x: X, series: [{ name: name, values: X.map(i => zhvi(base, i)) }] }, xFormat: when, yFormat: usdK }, { features: [tooltip(), zoom()] });
    const m = bar(map.host, { label: 'Median sale price by state (USD K)', orientation: 'horizontal', categories: REGIONS.map(r => r.name), series: [{ name: 'Median sale price', values: REGIONS.map(r => r.median), color: '#006aff' }], yAxis: { format: (v: number) => `$${Math.round(v)}K` } }, { features: [tooltip()] });
    d.add(l); d.add(m);
    d.add(bar(metro.host, { label: 'Metro year-over-year appreciation (%)', categories: ['Hartford', 'Buffalo', 'Chicago', 'Seattle', 'Phoenix', 'Austin'], series: [{ name: 'YoY', values: [7.4, 6.1, 4.8, 3.2, -0.6, -3.9] }] }, { features: [tooltip()] }));
    m.on('select', () => {
      const index = m.readout()?.point.pointIndex;
      const id = index === undefined ? undefined : REGIONS[index]?.id;
      if (id) inner.setFilter('region', id === region?.id ? null : id);
    });
    trend.actions.append(actionButton('Reset zoom', () => l.zoom.reset()));
    const last = zhvi(base, 119);
    const yoy = ((last / zhvi(base, 107) - 1) * 100).toFixed(1);
    const header = el('header', 'sc23-bar', el('span', 'sc23-logo', 'Zillow'), el('span', 'sc23-nav', 'Buy'), el('span', 'sc23-nav', 'Rent'), el('span', 'sc23-nav', 'Sell'), el('span', 'sc23-nav sc23-nav--on', 'Research'));
    const hero = el('section', 'sc23-hero', el('div', '', el('h1', 'sc23-title', `${name} home values`), el('p', 'sc23-lede', 'Typical value of homes in the 35th–65th percentile range.')),
      el('div', 'sc23-value', el('strong', '', usdK(last)), el('span', '', `${yoy}% past year`)), el('label', 'sc23-label', 'State ', select));
    inner.root.append(header, el('main', 'sc23-main', hero, trend.root, el('div', 'sc23-grid', map.root, metro.root)));
    return d.run;
  });
}

const showcase: ShowcaseDefinition = {
  id: '23',
  title: 'Zillow — Home Value & Metro Trends',
  lede: 'Ten years of home values, median prices ranked by state, and which metros are still appreciating.',
  pages: [{ id: 'overview', title: 'Home values', summary: 'Values jumped in 2020–22 and have flattened since; pick a state in the ranking.', render: homes }],
};
export default showcase;
