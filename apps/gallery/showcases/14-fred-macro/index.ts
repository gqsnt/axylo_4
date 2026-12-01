// FRED style series page: institutional navy header, series-code pill, timeframe buttons that set the shared x
// domain, recession bands as annotations, and CSV/SVG export. Monthly values are deterministic synthetic data.
import './style.css';
import { line } from 'axylo/charts/line';
import { area } from 'axylo/charts/area';
import { bar } from 'axylo/charts/bar';
import { annotations } from 'axylo/features/chrome';
import { tooltip } from 'axylo/features/tooltip';
import { exportSvg, toCsv } from 'axylo/export';
import { csvButton, disposer, el, svgButton, type ShowcaseDefinition } from '../../shell/kit.ts';

const N = 25 * 12;
const T = Float64Array.from({ length: N }, (_, i) => 2000 + i / 12);
const cpi = Float64Array.from(T, (t, i) => Math.round((2.4 + 0.9 * Math.sin(i / 14) - (t > 2009 && t < 2010 ? 2.6 : 0) + 6.2 * Math.exp(-(((t - 2022.5) / 0.9) ** 2))) * 10) / 10);
const funds = Float64Array.from(T, t => Math.round(Math.max(0.08, t < 2001.5 ? 6.2 - (t - 2000) * 2 : t < 2004.5 ? 1.1 : t < 2007.5 ? 1 + (t - 2004.5) * 1.4 : t < 2009 ? 5.2 - (t - 2007.5) * 3.4 : t < 2016 ? 0.1 : t < 2019.5 ? (t - 2016) * 0.68 : t < 2020.3 ? 2.3 - (t - 2019.5) * 2.9 : t < 2022.2 ? 0.08 : Math.min(5.33, (t - 2022.2) * 3.6)) * 100) / 100);
const RECESSIONS = [[2001.17, 2001.83], [2007.92, 2009.42], [2020.08, 2020.33]] as const;
const MAX: readonly [number, number] = [2000, 2000 + (N - 1) / 12];
const pct = (v: number) => `${v.toFixed(1)}%`;
// Monthly samples are encoded as year + month/12; round to the month index so float noise never reaches the text.
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthFmt = (v: number) => {
  const m = Math.round(v * 12);
  const year = Math.floor(m / 12);
  const month = m - year * 12;
  return month === 0 ? String(year) : `${MONTH_NAMES[month]} ${year}`;
};

const showcase: ShowcaseDefinition = {
  id: '14',
  title: 'FRED — Macro Inflation & Recessions',
  lede: 'A FRED-style series page: CPI inflation with recession shading, the federal funds rate and component changes.',
  pages: [{
    id: 'series',
    title: 'CPIAUCSL',
    summary: 'Macro Inflation & Recessions',
    render(ctx) {
      const d = disposer();
      ctx.root.classList.add('sc-14');
      const band = RECESSIONS.map(([from, to]) => ({ kind: 'band' as const, axis: 'x' as const, from, to }));
      const cpiHost = el('div', 'sc14-host sc14-host--tall');
      const fundsHost = el('div', 'sc14-host');
      const compHost = el('div', 'sc14-host');
      const cpiOptions = (xDomain: readonly [number, number]) => ({ label: 'Consumer Price Index for All Urban Consumers, percent change from year ago', data: { x: T, series: [{ name: 'CPIAUCSL YoY', values: cpi, color: '#1f4e79' }] }, xDomain, xFormat: monthFmt, yFormat: pct });
      const fundsOptions = (xDomain: readonly [number, number]) => ({ label: 'Federal Funds Effective Rate (FEDFUNDS)', data: { x: T, series: [{ name: 'FEDFUNDS', values: funds, color: '#4a7fb0' }] }, xDomain, xFormat: monthFmt, xAxis: { format: monthFmt }, yAxis: { format: (v: number) => `${v.toFixed(2)}%` } });
      const cpiChart = line(cpiHost, cpiOptions(MAX), { features: [tooltip(), annotations({ items: [...band, { kind: 'line', axis: 'y', value: 2, label: '2% target' }] })] });
      const fundsChart = area(fundsHost, fundsOptions(MAX), { features: [tooltip(), annotations({ items: band })] });
      d.add(cpiChart); d.add(fundsChart);
      d.add(bar(compHost, {
        label: 'CPI components, percent change from year ago (latest)', orientation: 'horizontal',
        categories: ['Shelter', 'Transportation services', 'Food away from home', 'Medical care', 'Food at home', 'Apparel', 'New vehicles', 'Energy'],
        series: [{ name: 'YoY %', values: [5.4, 8.2, 4.1, 3.3, 1.2, 0.4, -0.9, -2.0], color: '#1f4e79' }],
        yAxis: { format: pct },
      }));

      const frames: readonly (readonly [string, readonly [number, number]])[] = [['5Y', [MAX[1] - 5, MAX[1]]], ['10Y', [MAX[1] - 10, MAX[1]]], ['MAX', MAX]];
      const range = el('div', 'sc14-range');
      range.setAttribute('role', 'group');
      range.setAttribute('aria-label', 'Timeframe');
      const buttons = frames.map(([label, dom]) => {
        const b = el('button', 'sc14-range-btn', label);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(label === 'MAX'));
        b.addEventListener('click', () => {
          for (const x of buttons) x.setAttribute('aria-pressed', String(x === b));
          cpiChart.update(cpiOptions(dom));
          fundsChart.update(fundsOptions(dom));
        });
        return b;
      });
      range.append(...buttons);
      const last = N - 1;
      ctx.root.append(
        el('header', 'sc14-head', el('span', 'sc14-logo', 'FRED'), el('span', 'sc14-org', 'Economic Data | Federal Reserve Bank of St. Louis')),
        el('main', 'sc14-main',
          el('nav', 'sc14-crumbs', 'Categories › Prices › Consumer Price Indexes (CPI and PCE)'),
          el('h1', 'sc14-title', 'Consumer Price Index for All Urban Consumers: All Items in U.S. City Average ', el('span', 'sc14-code', 'CPIAUCSL')),
          el('div', 'sc14-meta',
            el('dl', 'sc14-obs', el('dt', '', 'Observation:'), el('dd', '', `Dec 2024: ${pct(cpi[last]!)}`), el('dt', '', 'Units:'), el('dd', '', 'Percent Change from Year Ago, Seasonally Adjusted'), el('dt', '', 'Frequency:'), el('dd', '', 'Monthly'))),
          el('section', 'sc14-graph',
            el('div', 'sc14-toolbar', range, el('span', 'sc14-tools', csvButton('CPIAUCSL', () => toCsv(cpiChart), 'sc14-btn'), svgButton('CPIAUCSL', () => exportSvg(cpiChart), 'sc14-btn'))),
            cpiHost,
            el('p', 'sc14-note', 'Shaded areas indicate U.S. recessions. Source: U.S. Bureau of Labor Statistics (synthetic sample).')),
          el('div', 'sc14-pair',
            el('section', 'sc14-graph', el('h2', 'sc14-h2', 'Federal Funds Effective Rate ', el('span', 'sc14-code', 'FEDFUNDS')), fundsHost),
            el('section', 'sc14-graph', el('h2', 'sc14-h2', 'Components, YoY change'), compHost)),
        ),
      );
      return () => d.run();
    },
  }],
};
export default showcase;
