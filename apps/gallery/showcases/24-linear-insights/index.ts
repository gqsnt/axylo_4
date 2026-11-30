// Linear Insights for one team: the current cycle's burn-up against its scope line, plus velocity, lead time and
// estimate accuracy. Dark theme is set through the Axylo custom properties in style.css, not per-chart options.
import './style.css';
import { area, bar, line, scatter, tooltip } from 'axylo';
import { annotations } from 'axylo/features/chrome';
import { disposer, el, panel, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { normalSample } from '../../data/datasets.ts';

const DAYS = Array.from({ length: 14 }, (_, i) => i + 1);
const SCOPE = DAYS.map(d => (d < 6 ? 42 : d < 10 ? 48 : 51));
const DONE = DAYS.map(d => Math.round(3.4 * d + 1.6 * Math.sin(d) + (d > 9 ? 2 : 0)));
const CYCLES = ['C17', 'C18', 'C19', 'C20', 'C21', 'C22', 'C23', 'C24'];

function insights(ctx: PageContext): () => void {
  const d = disposer();
  ctx.root.classList.add('sc-24');
  const burn = panel('Cycle 24 · Burn-up', 'Points completed vs scope, Nov 16 – Nov 29', 'tall');
  const vel = panel('Velocity', 'Points completed per cycle');
  const lead = panel('Lead time', 'Median days from created to done');
  const est = panel('Estimate vs actual', 'Each issue in the last 4 cycles · days in progress');
  d.add(area(burn.host, { label: 'Cycle 24 burn-up (points)', data: { x: DAYS, series: [{ name: 'Completed', values: DONE }, { name: 'Scope', values: SCOPE }] }, xAxis: { format: (v: number) => `Day ${v}` } }, {
    features: [tooltip(), annotations({ items: [{ kind: 'line', axis: 'y', value: 51, label: 'Scope target 51 pts' }, { kind: 'line', axis: 'x', value: 6, label: 'Scope +6' }] })],
  }));
  d.add(bar(vel.host, { label: 'Velocity by cycle (points)', categories: CYCLES, series: [{ name: 'Completed', values: [31, 36, 34, 40, 38, 44, 41, 47] }] }, { features: [tooltip()] }));
  d.add(line(lead.host, { label: 'Median lead time (days)', data: { x: [1, 2, 3, 4, 5, 6, 7, 8], series: [{ name: 'Lead time', values: [9.4, 8.8, 9.1, 7.6, 7.2, 6.4, 6.9, 5.8] }] }, xFormat: (v: number) => CYCLES[Math.round(v) - 1] ?? '', yFormat: (v: number) => `${v} d` }, { features: [tooltip()] }));
  d.add(scatter(est.host, { label: 'Estimate (points) vs cycle time (days)', series: [{ name: 'Issues', x: normalSample(90, 3, 1.4, 21), y: normalSample(90, 4.2, 2, 22) }], xAxis: { label: 'Estimate (points)' }, yAxis: { label: 'Cycle time (days)' } }, { features: [tooltip()] }));
  const side = el('nav', 'sc24-side', el('span', 'sc24-ws', 'Acme Eng'), el('span', 'sc24-link', 'Inbox'), el('span', 'sc24-link', 'My issues'), el('span', 'sc24-group', 'Your teams'), el('span', 'sc24-link', 'Platform'), el('span', 'sc24-link sc24-link--on', 'Insights'), el('span', 'sc24-link', 'Cycles'));
  side.setAttribute('aria-label', 'Workspace');
  const head = el('header', 'sc24-head', el('h1', 'sc24-title', 'Platform · Insights'), el('span', 'sc24-chip', 'Cycle 24 · Active'), el('span', 'sc24-chip', '47 / 51 pts'));
  ctx.root.append(el('div', 'sc24-app', side, el('main', 'sc24-main', head, burn.root, el('div', 'sc24-grid', vel.root, lead.root), est.root)));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '24',
  title: 'Linear — Cycle Velocity & Burn-up',
  lede: 'Is the cycle on track? Burn-up against scope, velocity, lead time and estimate accuracy.',
  pages: [{ id: 'overview', title: 'Insights', summary: 'Scope grew twice mid-cycle; velocity is still rising and lead time falling.', render: insights }],
};
export default showcase;
