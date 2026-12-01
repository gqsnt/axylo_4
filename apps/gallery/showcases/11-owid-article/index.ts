// Our World in Data style research article: serif editorial page, Chart | Bar | Table tabs and country pills that
// drive the main line chart. Data are deterministic, synthetic curves (no randomness) so screenshots are stable.
import './style.css';
import { line } from 'axylo/charts/line';
import { bar } from 'axylo/charts/bar';
import { slope } from 'axylo/charts/slope';
import { tooltip } from 'axylo/features/tooltip';
import { legend } from 'axylo/features/chrome';
import { exportSvg, toCsv } from 'axylo/export';
import { csvButton, disposer, el, svgButton, type ShowcaseDefinition } from '../../shell/kit.ts';

const COUNTRIES = [
  { name: 'Norway', base: 58, rise: 0.6 }, { name: 'Germany', base: 4, rise: 1.4 }, { name: 'United Kingdom', base: 2, rise: 1.5 },
  { name: 'China', base: 16, rise: 0.4 }, { name: 'India', base: 30, rise: -0.3 }, { name: 'United States', base: 6, rise: 0.6 },
] as const;
const YEARS = Float64Array.from({ length: 34 }, (_, i) => 1990 + i);
const share = (base: number, rise: number) => Float64Array.from(YEARS, (_, i) => Math.round((base + rise * i + 1.2 * Math.sin(i / 2.5)) * 10) / 10);

const showcase: ShowcaseDefinition = {
  id: '11',
  title: 'Our World in Data — Interactive Research',
  lede: 'Share of primary energy from renewables: an interactive research article with chart, ranked bar and table views.',
  pages: [{
    id: 'overview',
    title: 'Renewable energy',
    summary: 'Interactive Research',
    render(ctx) {
      const d = disposer();
      ctx.root.classList.add('sc-11');
      const selected = new Set<string>(['Germany', 'United Kingdom', 'China', 'India']);
      const seriesFor = () => COUNTRIES.filter(c => selected.has(c.name)).map(c => ({ name: c.name, values: share(c.base, c.rise) }));
      const lineOptions = () => ({ label: 'Share of primary energy from renewables, 1990–2023', data: { x: YEARS, series: seriesFor() }, xFormat: (v: number) => String(Math.round(v)), yFormat: (v: number) => `${v.toFixed(1)}%` });

      const lineHost = el('div', 'sc11-host sc11-host--main');
      const rankHost = el('div', 'sc11-host sc11-host--main');
      const tableNote = el('p', 'sc11-note', 'The table view lists every value plotted in the chart.');
      const chartView = el('div', 'sc11-view', lineHost);
      const rankView = el('div', 'sc11-view sc11-hidden', rankHost);
      const tableView = el('div', 'sc11-view sc11-hidden', tableNote);
      const mainChart = line(lineHost, lineOptions(), { features: [tooltip(), legend()] });
      d.add(mainChart);
      // OWID's bar view: countries ranked by renewable share of electricity, largest first.
      const ranking = [
        { name: 'Norway', value: 98.4 }, { name: 'Brazil', value: 89.2 }, { name: 'Canada', value: 68.7 }, { name: 'Germany', value: 52.6 },
        { name: 'United Kingdom', value: 47.3 }, { name: 'Spain', value: 50.1 }, { name: 'China', value: 31.6 }, { name: 'United States', value: 22.7 },
        { name: 'India', value: 19.8 }, { name: 'Japan', value: 22.1 },
      ].sort((a, b) => b.value - a.value);
      const rankChart = bar(rankHost, {
        label: 'Share of electricity from renewables, 2023', orientation: 'horizontal', categories: ranking.map(r => r.name),
        series: [{ name: 'Renewable share of electricity', values: ranking.map(r => r.value), color: '#2b7a9e' }], yAxis: { format: (v: number) => `${v.toFixed(1)}%` },
      }, { features: [tooltip()] });
      d.add(rankChart);

      const tabs = el('div', 'sc11-tabs');
      tabs.setAttribute('role', 'tablist');
      const views = { Chart: chartView, Bar: rankView, Table: tableView } as const;
      const tabButtons = (Object.keys(views) as (keyof typeof views)[]).map(name => {
        const b = el('button', 'sc11-tab', name);
        b.type = 'button';
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', String(name === 'Chart'));
        b.addEventListener('click', () => {
          for (const [k, v] of Object.entries(views)) v.classList.toggle('sc11-hidden', k !== name && !(name === 'Table' && k === 'Chart'));
          for (const t of tabButtons) t.setAttribute('aria-selected', String(t === b));
          if (name === 'Table') mainChart.openTable(); else mainChart.closeTable();
        });
        return b;
      });
      tabs.append(...tabButtons);

      const pills = el('div', 'sc11-pills');
      pills.setAttribute('role', 'group');
      pills.setAttribute('aria-label', 'Countries shown');
      for (const c of COUNTRIES) {
        const p = el('button', 'sc11-pill', c.name);
        p.type = 'button';
        p.setAttribute('aria-pressed', String(selected.has(c.name)));
        p.addEventListener('click', () => {
          if (selected.has(c.name)) { if (selected.size > 1) selected.delete(c.name); } else selected.add(c.name);
          p.setAttribute('aria-pressed', String(selected.has(c.name)));
          mainChart.update(lineOptions());
        });
        pills.append(p);
      }

      const slopeHost = el('div', 'sc11-host');
      d.add(slope(slopeHost, { label: 'Renewable share, 2003 vs 2023', columns: ['2003', '2023'], series: COUNTRIES.map(c => { const s = share(c.base, c.rise); return { name: c.name, values: [s[13]!, s[33]!] }; }) }));
      const barHost = el('div', 'sc11-host');
      d.add(bar(barHost, { label: 'Renewable energy per capita, 2023 (kWh)', orientation: 'horizontal', categories: COUNTRIES.map(c => c.name), series: [{ name: 'kWh per person', values: [38_900, 6_200, 4_800, 3_100, 690, 6_900], color: '#c15065' }] }));

      ctx.root.append(
        el('header', 'sc11-masthead', el('span', 'sc11-brand', 'Our World in Data'), el('nav', 'sc11-nav', el('span', '', 'Browse by topic'), el('span', '', 'Data explorers'), el('span', '', 'Resources'), el('span', '', 'About'))),
        el('article', 'sc11-article',
          el('p', 'sc11-kicker', 'Energy · Renewable energy'),
          el('h1', 'sc11-title', 'Renewable energy'),
          el('p', 'sc11-lede', 'Transitioning our energy systems towards renewable sources is one of the main ways to reduce CO₂ emissions. How quickly are countries making the shift?'),
          el('figure', 'sc11-figure',
            el('div', 'sc11-figure-head', el('h2', 'sc11-figure-title', 'Share of primary energy from renewable sources'), el('p', 'sc11-figure-sub', 'Measured as a percentage of primary energy, using the substitution method.')),
            el('div', 'sc11-controls', tabs, pills),
            chartView, rankView, tableView,
            el('footer', 'sc11-source', el('span', '', 'Data source: Energy Institute — Statistical Review of World Energy (synthetic sample)'), el('span', 'sc11-export', csvButton('owid-renewables', () => toCsv(mainChart), 'sc11-btn'), svgButton('owid-renewables', () => exportSvg(mainChart), 'sc11-btn'))),
          ),
          el('div', 'sc11-pair',
            el('figure', 'sc11-figure', el('h2', 'sc11-figure-title', 'Change over two decades'), slopeHost),
            el('figure', 'sc11-figure', el('h2', 'sc11-figure-title', 'Renewables per person'), barHost)),
          el('p', 'sc11-cite', 'Cite this work: Our World in Data style recreation. All visualizations are licensed under CC BY.'),
        ),
      );
      return () => d.run();
    },
  }],
};
export default showcase;
