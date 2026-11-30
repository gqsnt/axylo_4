// Tier 1 · Default. Every chart is the plain two-argument call: a host and the data. No features, no formats,
// no tokens; this is what a team gets on day one.
import { area, bar, donut, line } from 'axylo';
import { disposer, grid, kpiStrip, panel, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';

const MONTH = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const MRR = [182, 189, 197, 204, 216, 225, 231, 244, 256, 263, 279, 291];
const SIGNUPS = [410, 388, 452, 497, 463, 521, 548, 502, 589, 611, 640, 702];
const Q = ['Q1', 'Q2', 'Q3', 'Q4'];

function growth(ctx: PageContext): () => void {
  const d = disposer();
  const mrr = panel('Monthly recurring revenue', 'Thousands of USD, month 1–12 of FY26', 'tall');
  const sign = panel('New signups per quarter');
  d.add(line(mrr.host, { label: 'MRR (k USD)', data: { x: MONTH, series: [{ name: 'MRR', values: MRR }] } }));
  d.add(bar(sign.host, { label: 'Signups per quarter', categories: Q, series: [{ name: 'Signups', values: [1250, 1481, 1639, 1953] }] }));
  const k = kpiStrip([
    { label: 'MRR (Dec)', value: '$291k', delta: '+60% YoY', trend: 'up' },
    { label: 'Signups (FY)', value: String(SIGNUPS.reduce((a, b) => a + b, 0)), delta: '+18% vs FY25', trend: 'up' },
    { label: 'Net revenue retention', value: '112%', delta: 'flat', trend: 'flat' },
  ]);
  ctx.root.append(k.root, grid(1, mrr.root), grid(1, sign.root));
  return d.run;
}

function planMix(ctx: PageContext): () => void {
  const d = disposer();
  const mix = panel('MRR by plan', 'Thousands of USD per month');
  const share = panel('Customers by plan', 'December');
  d.add(area(mix.host, { label: 'MRR by plan (k USD)', data: { x: MONTH, series: [
    { name: 'Starter', values: [38, 39, 40, 41, 42, 43, 43, 45, 46, 46, 48, 49] },
    { name: 'Team', values: [92, 95, 99, 102, 108, 112, 115, 121, 127, 130, 138, 143] },
    { name: 'Enterprise', values: [52, 55, 58, 61, 66, 70, 73, 78, 83, 87, 93, 99] },
  ] }, stacked: true }));
  d.add(donut(share.host, { label: 'Customers by plan', data: [{ label: 'Starter', value: 1240 }, { label: 'Team', value: 610 }, { label: 'Enterprise', value: 48 }] }));
  ctx.root.append(grid(2, mix.root, share.root));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '01',
  title: 'SaaS Revenue & Growth',
  lede: 'A founder’s monthly look at revenue, signups and plan mix, drawn with nothing but default calls.',
  pages: [
    { id: 'growth', title: 'MRR & signups', summary: 'Recurring revenue climbs steadily; Q4 signups are the best quarter yet.', render: growth },
    { id: 'plans', title: 'Plan mix', summary: 'Team plans carry half of MRR; Enterprise is few customers but fast-growing revenue.', render: planMix },
  ],
};
export default showcase;
