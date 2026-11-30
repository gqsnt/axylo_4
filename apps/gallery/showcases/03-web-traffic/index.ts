// Tier 1 · Default. A one-page product analytics overview, three default calls in a dashboard grid.
import { area, bar, line } from 'axylo';
import { disposer, grid, kpiStrip, panel, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';

const DAYS = Array.from({ length: 30 }, (_, i) => i + 1);
// Weekly rhythm: weekdays high, weekends low, plus a slow upward drift.
const SESSIONS = DAYS.map(d => Math.round(8200 + d * 45 + ((d % 7 === 6 || d % 7 === 0) ? -2100 : 0) + 350 * Math.sin(d / 3)));
const BOUNCE = DAYS.map(d => Math.round((44 - d * 0.18 + 2 * Math.sin(d / 2)) * 10) / 10);

function overview(ctx: PageContext): () => void {
  const d = disposer();
  const sess = panel('Daily sessions', 'Day 1–30 of November', 'tall');
  const chan = panel('Top channels', 'Sessions this month');
  const bounce = panel('Bounce rate', 'Percent of single-page sessions');
  d.add(area(sess.host, { label: 'Daily sessions', data: { x: DAYS, series: [{ name: 'Sessions', values: SESSIONS }] } }));
  d.add(bar(chan.host, { label: 'Sessions by channel', categories: ['Organic search', 'Direct', 'Referral', 'Social', 'Email', 'Paid'], series: [{ name: 'Sessions', values: [98400, 61200, 30100, 22800, 14500, 9800] }] }));
  d.add(line(bounce.host, { label: 'Bounce rate (%)', data: { x: DAYS, series: [{ name: 'Bounce rate', values: BOUNCE }] } }));
  const total = SESSIONS.reduce((a, b) => a + b, 0);
  const k = kpiStrip([
    { label: 'Sessions', value: total.toLocaleString('en-US'), delta: '+9.4% MoM', trend: 'up' },
    { label: 'Avg. session', value: '3m 12s', delta: '+8s', trend: 'up' },
    { label: 'Bounce rate', value: `${BOUNCE[29]}%`, delta: '−5.6 pts', trend: 'down' },
  ]);
  ctx.root.append(k.root, grid(1, sess.root), grid(2, chan.root, bounce.root));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '03',
  title: 'Product Traffic & Engagement',
  lede: 'The monthly traffic page a marketing team checks on Monday morning.',
  pages: [{ id: 'overview', title: 'Traffic overview', summary: 'Weekday peaks, weekend dips, and a bounce rate that keeps falling.', render: overview }],
};
export default showcase;
