// Tier 4 · Full custom. A long-form article: serif type, a narrow reading column and warm ink colours come from
// one wrapper class (`.g-paper` sets --axylo-series-* and --axylo-font-family); the charts sit between paragraphs
// with annotations that carry the story.
import { area, bar, line, tooltip } from 'axylo';
import { annotations, legend } from 'axylo/features/chrome';
import { disposer, el, panel, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';

const YEARS = Array.from({ length: 25 }, (_, i) => 2001 + i);
// Median rent as a share of median renter income, a slow climb with a dip after 2009 and a jump after 2020.
const BURDEN = YEARS.map(y => Math.round((24.5 + (y - 2001) * 0.32 - (y >= 2009 && y <= 2012 ? 1.1 : 0) + (y >= 2021 ? 2.4 + (y - 2021) * 0.5 : 0)) * 10) / 10);
const WAGES = YEARS.map(y => Math.round(100 * (1 + 0.021 * (y - 2001))));
const RENTS = YEARS.map(y => Math.round(100 * (1 + 0.034 * (y - 2001) + (y >= 2021 ? 0.06 * (y - 2020) : 0))));
const year = (v: number): string => String(Math.round(v));

function article(ctx: PageContext): () => void {
  const d = disposer();
  const c1 = panel('Rent takes a bigger bite', 'Median rent as a share of median renter income, %');
  const c2 = panel('Rents outran wages', 'Index, 2001 = 100');
  const c3 = panel('Where the squeeze is worst', 'Share of renters paying over 30% of income, 2025');
  d.add(line(c1.host, { label: 'Rent as share of renter income (%)', data: { x: YEARS, series: [{ name: 'Rent burden', values: BURDEN }] }, xFormat: year, yFormat: (v: number) => `${v}%` }, {
    features: [tooltip(), annotations({ items: [{ kind: 'band', axis: 'x', from: 2008.5, to: 2012.5, label: 'Housing crash' }, { kind: 'line', axis: 'y', value: 30, label: '“Cost-burdened” line' }] })],
  }));
  d.add(area(c2.host, { label: 'Rent and wage index (2001 = 100)', data: { x: YEARS, series: [{ name: 'Rents', values: RENTS }, { name: 'Wages', values: WAGES }] }, xAxis: { format: year } }, { features: [tooltip(), legend()] }));
  d.add(bar(c3.host, { label: 'Cost-burdened renters by metro (%)', categories: ['Miami', 'Los Angeles', 'New York', 'Boston', 'Denver', 'Chicago', 'Dallas', 'Pittsburgh'], series: [{ name: 'Cost-burdened', values: [61, 58, 53, 50, 48, 46, 44, 39] }] }, { features: [tooltip()] }));
  const p = (text: string) => el('p', 'g-prose', text);
  ctx.root.append(el('article', 'g-paper',
    el('p', 'g-kicker', 'Housing'),
    el('h2', 'g-headline', 'A quarter century of rent, in three charts'),
    el('p', 'g-dek', 'Rents have grown faster than paychecks for most of the past 25 years. The gap widened sharply after 2020.'),
    el('p', 'g-byline', 'By the Data Desk · Illustrative figures'),
    p('In 2001, the typical renter household spent about a quarter of its income on rent. By 2025 that share had crossed the line housing economists use to mark a household as cost-burdened.'),
    c1.root,
    p('The climb was not steady. The housing crash briefly cooled rents, but the pause lasted only a few years before the trend resumed.'),
    el('blockquote', 'g-pull', 'Since 2001, rents have risen about twice as fast as the wages of the people who pay them.'),
    c2.root,
    p('The pressure is not shared evenly. In the most expensive coastal metros, more than half of renters now pay above the 30 percent threshold.'),
    c3.root,
    p('Hover or tab through any chart to read exact values; every chart also reads aloud as a summary for screen readers.')));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '10',
  title: 'Editorial Data Story',
  lede: 'A magazine-style article where charts sit inside the narrative, styled like the publication around them.',
  pages: [{ id: 'article', title: 'The rent squeeze', summary: 'One long-form story with three embedded charts.', render: article }],
};
export default showcase;
