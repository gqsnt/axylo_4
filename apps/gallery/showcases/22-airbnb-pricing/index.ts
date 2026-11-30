// An Airbnb host "market insights" page: pick a neighbourhood and every chart rebuilds for it. All prices come from a
// seeded sample so the page renders identically on every load.
import './style.css';
import { bar, calendar, histogram, line, tooltip } from 'axylo';
import { disposer, el, fmt, monthLabel, panel, remountOnFilter, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { normalSample } from '../../data/datasets.ts';

const HOODS = [{ value: 'mission', label: 'Mission' }, { value: 'soma', label: 'SoMa' }, { value: 'marina', label: 'Marina' }, { value: 'sunset', label: 'Outer Sunset' }] as const;
const BASE: Readonly<Record<string, number>> = { '': 218, mission: 196, soma: 241, marina: 289, sunset: 162 };
const SEED: Readonly<Record<string, number>> = { '': 3, mission: 5, soma: 7, marina: 11, sunset: 13 };
const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const usd = (v: number): string => `$${Math.round(v)}`;

// 2026 day by day; occupancy peaks in late summer and on Friday/Saturday nights.
function occupancy(bump: number): { dates: string[]; values: Float64Array } {
  const dates: string[] = [];
  const values = new Float64Array(365);
  for (let i = 0; i < 365; i++) {
    const day = new Date(Date.UTC(2026, 0, 1 + i));
    dates.push(day.toISOString().slice(0, 10));
    const weekend = day.getUTCDay() === 5 || day.getUTCDay() === 6 ? 12 : 0;
    values[i] = Math.max(20, Math.min(100, Math.round(62 + 22 * Math.sin((i - 100) / 58) + weekend + bump)));
  }
  return { dates, values };
}

function market(ctx: PageContext): () => void {
  ctx.root.classList.add('sc-22');
  return remountOnFilter(ctx, inner => {
    const d = disposer();
    const key = inner.filter.hood ?? '';
    const base = BASE[key] ?? 218;
    const name = HOODS.find(h => h.value === key)?.label ?? 'All San Francisco';
    const pills = el('div', 'sc22-pills');
    pills.setAttribute('role', 'group');
    pills.setAttribute('aria-label', 'Neighborhood');
    for (const choice of [{ value: '', label: 'All' }, ...HOODS]) {
      const b = el('button', 'sc22-pill', choice.label);
      b.type = 'button';
      b.dataset.value = choice.value;
      b.setAttribute('aria-pressed', String(choice.value === key));
      b.addEventListener('click', () => inner.setFilter('hood', choice.value || null));
      pills.append(b);
    }
    const dist = panel('Nightly price distribution', `${name} · active listings`);
    const cal = panel('Occupancy calendar', '2026 · share of nights booked, %', 'tall');
    const adr = panel('Average daily rate', 'Monthly, USD');
    const rev = panel('Revenue by neighborhood', 'Trailing 12 months, USD millions');
    d.add(histogram(dist.host, { label: `Nightly price, ${name} (USD)`, values: normalSample(420, base, base * 0.28, SEED[key] ?? 3) }, { features: [tooltip()] }));
    const occ = occupancy((base - 218) / 6);
    d.add(calendar(cal.host, { label: `Occupancy by night, ${name} (%)`, dates: occ.dates, values: occ.values, colorRange: [20, 100] }, { features: [tooltip()] }));
    d.add(line(adr.host, { label: `Average daily rate, ${name} (USD)`, data: { x: MONTHS, series: [{ name: '2026', values: MONTHS.map(m => Math.round(base * (0.86 + 0.2 * Math.sin((m - 3) / 2)))) }, { name: '2025', values: MONTHS.map(m => Math.round(base * (0.8 + 0.18 * Math.sin((m - 3) / 2)))) }] }, xFormat: monthLabel, yFormat: usd }, { features: [tooltip()] }));
    d.add(bar(rev.host, { label: 'Revenue by neighborhood (USD M)', categories: HOODS.map(h => h.label), series: [{ name: 'Revenue', values: [38.2, 44.9, 31.4, 18.7] }] }, { features: [tooltip()] }));
    const stats = el('dl', 'sc22-stats', ...([['Median nightly', usd(base)], ['Occupancy', `${Math.round(64 + (base - 218) / 6)}%`], ['RevPAR', usd(base * 0.64)], ['Active listings', fmt.int.format(Math.round(base * 9.3))]] as const)
      .map(([k, v]) => el('div', 'sc22-stat', el('dt', '', k), el('dd', '', v))));
    const top = el('header', 'sc22-top', el('span', 'sc22-logo', 'airbnb'), el('span', 'sc22-search', 'San Francisco · Any week · Entire home'));
    inner.root.append(top, el('main', 'sc22-main', el('h1', 'sc22-title', `Market insights · ${name}`), pills, stats,
      el('div', 'sc22-grid', dist.root, adr.root), cal.root, rev.root));
    return d.run;
  });
}

const showcase: ShowcaseDefinition = {
  id: '22',
  title: 'Airbnb — Market Pricing & Occupancy',
  lede: 'What hosts charge, when guests book, and which neighborhoods earn the most.',
  pages: [{ id: 'overview', title: 'Market insights', summary: 'Prices cluster near the median; summer weekends fill first.', render: market }],
};
export default showcase;
