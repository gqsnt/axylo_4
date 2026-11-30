// Tier 2 · Small tweak. Same charts as a default page, plus the few options an executive report needs: a `$M`
// number format, a legend, and a target line drawn as an annotation.
import { bar, line, tooltip, waterfall } from 'axylo';
import { annotations, legend } from 'axylo/features/chrome';
import { disposer, el, grid, kpiStrip, panel, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';

const usdM = (v: number): string => `$${v.toFixed(v % 1 === 0 ? 0 : 1)}M`;
const QUARTERS = ['Q1 25', 'Q2 25', 'Q3 25', 'Q4 25', 'Q1 26', 'Q2 26', 'Q3 26', 'Q4 26'];
const quarter = (v: number): string => QUARTERS[Math.round(v) - 1] ?? '';
const X = [1, 2, 3, 4, 5, 6, 7, 8];

function revenue(ctx: PageContext): () => void {
  const d = disposer();
  const rev = panel('Revenue vs plan', 'Quarterly, USD millions', 'tall');
  d.add(line(rev.host, {
    label: 'Quarterly revenue vs plan',
    data: { x: X, series: [{ name: 'Actual', values: [38.2, 40.1, 41.8, 44.6, 45.9, 47.3, 49.8, 52.4] }, { name: 'Plan', values: [39, 40.5, 42, 44, 46, 48, 50, 52] }] },
    xFormat: quarter, yFormat: usdM,
  }, { features: [tooltip(), legend(), annotations({ items: [{ kind: 'line', axis: 'y', value: 48, label: 'FY26 run-rate target' }, { kind: 'band', axis: 'x', from: 4.5, to: 8.5, label: 'FY26' }] })] }));
  const k = kpiStrip([
    { label: 'Q4 revenue', value: '$52.4M', delta: '+17% YoY', trend: 'up' },
    { label: 'vs plan', value: '+$0.4M', delta: 'Ahead 3 of 4 quarters', trend: 'up' },
    { label: 'Operating margin', value: '21.4%', delta: '+1.9 pts', trend: 'up' },
  ]);
  ctx.root.append(k.root, grid(1, rev.root), el('p', 'g-note', 'Q2 26 missed plan by $0.7M after the EMEA reseller transition; Q3–Q4 recovered.'));
  return d.run;
}

function margin(ctx: PageContext): () => void {
  const d = disposer();
  const reg = panel('Operating margin by region', 'FY26, percent');
  const bridge = panel('Operating income bridge', 'FY25 → FY26, USD millions');
  d.add(bar(reg.host, { label: 'Operating margin by region (%)', categories: ['North America', 'EMEA', 'APAC', 'LATAM'], series: [{ name: 'FY25', values: [22.1, 17.4, 15.8, 9.6] }, { name: 'FY26', values: [24.0, 18.9, 19.2, 11.3] }] }, { features: [tooltip(), legend()] }));
  d.add(waterfall(bridge.host, { label: 'Operating income bridge (USD M)', steps: [{ label: 'FY25', value: 33.2, kind: 'total' }, { label: 'Volume', value: 6.8 }, { label: 'Pricing', value: 3.1 }, { label: 'COGS', value: -2.4 }, { label: 'Opex', value: -1.9 }, { label: 'FX', value: -0.6 }, { label: 'FY26', kind: 'total' }] }, { features: [tooltip()] }));
  ctx.root.append(grid(1, reg.root), grid(1, bridge.root));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '04',
  title: 'Quarterly Board Report',
  lede: 'The two exhibits a CFO brings to the board: revenue against plan, and where margin came from.',
  pages: [
    { id: 'revenue', title: 'Revenue vs target', summary: 'Seven of eight quarters at or above plan; FY26 exits above the run-rate target.', render: revenue },
    { id: 'margin', title: 'Regional margin', summary: 'Every region improved; volume and pricing more than paid for higher costs.', render: margin },
  ],
};
export default showcase;
