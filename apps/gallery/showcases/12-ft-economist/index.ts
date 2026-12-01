// Financial Times style data story: salmon paper, serif display headline, claret/teal palette and annotated charts
// set inside a single reading column. Series are deterministic synthetic figures.
import './style.css';
import { line } from 'axylo/charts/line';
import { bar } from 'axylo/charts/bar';
import { dumbbell } from 'axylo/charts/dumbbell';
import { annotations, legend } from 'axylo/features/chrome';
import { tooltip } from 'axylo/features/tooltip';
import { disposer, el, type ShowcaseDefinition } from '../../shell/kit.ts';

const MONTHS = Float64Array.from({ length: 60 }, (_, i) => 2020 + i / 12);
const inflation = Float64Array.from(MONTHS, (_, i) => Math.round((1.5 + 9.6 * Math.exp(-(((i - 33) / 9) ** 2)) + (i > 40 ? 0.9 : 0)) * 10) / 10);
const wages = Float64Array.from(MONTHS, (_, i) => Math.round((2.8 + 4.8 / (1 + Math.exp(-(i - 34) / 4))) * 10) / 10);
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
  id: '12',
  title: 'Financial Times — Editorial Data Story',
  lede: 'An editorial data story on real wages, productivity and pay gaps in the house style of a financial newspaper.',
  pages: [{
    id: 'story',
    title: 'Real wages',
    summary: 'Editorial Data Story',
    render(ctx) {
      const d = disposer();
      ctx.root.classList.add('sc-12');
      const lineHost = el('div', 'sc12-host sc12-host--tall');
      const barHost = el('div', 'sc12-host');
      const gapHost = el('div', 'sc12-host');
      d.add(line(lineHost, {
        label: 'UK annual wage growth vs CPI inflation, 2020–2024',
        data: { x: MONTHS, series: [{ name: 'CPI inflation', values: inflation, color: '#990f3d' }, { name: 'Regular pay growth', values: wages, color: '#0d7680' }] },
        xFormat: monthFmt, yFormat: pct,
      }, { features: [tooltip(), legend(), annotations({ items: [
        { kind: 'band', axis: 'x', from: 2021.6, to: 2023.4, label: 'Real wages falling' },
        { kind: 'point', x: 2022.75, y: 11.1, label: 'Inflation peaks at 11.1%' },
        { kind: 'line', axis: 'y', value: 2, label: 'BoE 2% target' },
      ] })] }));
      d.add(bar(barHost, {
        label: 'Output per hour by sector, % change since 2019', orientation: 'horizontal',
        categories: ['Information & comms', 'Finance', 'Manufacturing', 'Retail', 'Construction', 'Hospitality', 'Health'],
        series: [{ name: 'Productivity change', values: [9.4, 6.1, 3.2, 1.8, -1.4, -3.6, -4.9], color: '#0d7680' }],
        yAxis: { format: pct },
      }));
      d.add(dumbbell(gapHost, {
        label: 'Median hourly pay by region, men vs women (£)',
        categories: ['London', 'South East', 'Scotland', 'North West', 'Wales', 'North East'],
        start: [19.2, 16.1, 15.4, 14.6, 14.1, 13.8], end: [23.9, 19.4, 17.6, 16.9, 15.7, 15.4],
        startLabel: 'Women', endLabel: 'Men',
      }));
      ctx.root.append(
        el('div', 'sc12-rule'),
        el('header', 'sc12-top', el('span', 'sc12-section', 'UK economy'), el('span', 'sc12-logo', 'FINANCIAL TIMES'), el('span', 'sc12-date', 'Monday 2 December 2024')),
        el('article', 'sc12-article',
          el('p', 'sc12-kicker', 'Data story'),
          el('h1', 'sc12-headline', 'Britain’s pay squeeze is over. The scars are not'),
          el('p', 'sc12-standfirst', 'Wages are finally outpacing prices, but two years of falling real incomes, uneven productivity and stubborn gaps have reshaped household finances.'),
          el('p', 'sc12-byline', 'By the Data Desk · 6 min read'),
          el('p', 'sc12-body', 'For most of 2022 and early 2023, consumer prices rose faster than pay. The shaded period on the chart below marks the stretch in which the average worker grew poorer in real terms.'),
          el('figure', 'sc12-figure', el('figcaption', 'sc12-cap', el('strong', '', 'Pay has overtaken prices'), el('span', '', 'Annual % change')), lineHost, el('p', 'sc12-source', 'Source: ONS (synthetic sample) · © FT')),
          el('p', 'sc12-body', 'The recovery is not shared evenly. Knowledge-intensive sectors have pulled ahead while labour-intensive services still produce less per hour than before the pandemic.'),
          el('div', 'sc12-pair',
            el('figure', 'sc12-figure', el('figcaption', 'sc12-cap', el('strong', '', 'A two-speed recovery'), el('span', '', 'Output per hour, % change since 2019')), barHost, el('p', 'sc12-source', 'Source: ONS (synthetic sample)')),
            el('figure', 'sc12-figure', el('figcaption', 'sc12-cap', el('strong', '', 'The gender pay gap persists'), el('span', '', 'Median hourly pay, £')), gapHost, el('p', 'sc12-source', 'Source: ASHE (synthetic sample)'))),
        ),
      );
      return () => d.run();
    },
  }],
};
export default showcase;
