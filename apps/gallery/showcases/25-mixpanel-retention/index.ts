// A Mixpanel board: segment pills (All / Enterprise / Self-Serve) live in the URL, so a deep link reopens the same
// view; every chart can switch to its data table. Sankey shows where onboarding users go after sign-up.
import './style.css';
import { funnel, heatmap, line, sankey, tooltip } from 'axylo';
import { legend } from 'axylo/features/chrome';
import { disposer, el, panel, remountOnFilter, tableToggle, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';

const SEGMENTS = [{ value: '', label: 'All users' }, { value: 'ent', label: 'Enterprise' }, { value: 'self', label: 'Self-Serve' }] as const;
const LIFT: Readonly<Record<string, number>> = { '': 0, ent: 8, self: -5 };
const COHORTS = ['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov'];
const WEEKS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const clamp = (v: number): number => Math.max(0, Math.min(100, Math.round(v)));
const retention = (c: number, m: number, l: number): number => (m === 0 ? 100 : clamp(36 + 0.8 * c + l + 60 * Math.exp(-m / 1.2) - 2 * m));

function board(ctx: PageContext): () => void {
  ctx.root.classList.add('sc-25');
  return remountOnFilter(ctx, inner => {
    const d = disposer();
    const key = inner.filter.segment ?? '';
    const l = LIFT[key] ?? 0;
    const scale = 1 + l / 40;
    const pills = el('div', 'sc25-pills');
    pills.setAttribute('role', 'group');
    pills.setAttribute('aria-label', 'Segment');
    for (const s of SEGMENTS) {
      const b = el('button', 'sc25-pill', s.label);
      b.type = 'button';
      b.dataset.value = s.value;
      b.setAttribute('aria-pressed', String(s.value === key));
      b.addEventListener('click', () => inner.setFilter('segment', s.value || null));
      pills.append(b);
    }
    const fun = panel('Onboarding conversion', 'Sign up → Invite teammate, 30-day window');
    const heat = panel('Retention by monthly cohort', 'Percent returning, months since sign-up', 'tall');
    const adopt = panel('Feature adoption', 'Weekly active users of each feature, %');
    const flow = panel('Retention by acquisition channel', 'Users by channel → retained at month 3', 'tall');
    const steps = [10000, 7400, 5100, 3300, 2100].map((v, i) => Math.round(v * (i === 0 ? 1 : scale ** i)));
    const f = funnel(fun.host, { label: 'Onboarding conversion funnel', stages: ['Sign up', 'Create project', 'Send first event', 'View report', 'Invite teammate'].map((name, i) => ({ name, value: steps[i]! })) }, { features: [tooltip()] });
    const vals: number[] = [];
    for (let c = 0; c < 6; c++) for (let m = 0; m < 6; m++) vals.push(m <= 5 - c ? retention(c, m, l) : Number.NaN);
    const h = heatmap(heat.host, { label: 'Cohort retention (%)', rows: 6, cols: 6, xLabels: ['M0', 'M1', 'M2', 'M3', 'M4', 'M5'], yLabels: COHORTS, values: vals }, { features: [tooltip()] });
    const a = line(adopt.host, { label: 'Feature adoption (% of WAU)', data: { x: WEEKS, series: [{ name: 'Reports', values: WEEKS.map(w => clamp(48 + l + 1.6 * w)) }, { name: 'Alerts', values: WEEKS.map(w => clamp(18 + l + 2.4 * w)) }, { name: 'Session replay', values: WEEKS.map(w => clamp(4 + l / 2 + 1.9 * w)) }] }, xFormat: (v: number) => `W${v}`, yFormat: (v: number) => `${v}%` }, { features: [tooltip(), legend()] });
    const chan = [['Organic search', 4200], ['Paid social', 2600], ['Referral', 1900], ['Partner', 1300]] as const;
    const rate = [0.42, 0.24, 0.51, 0.47].map(r => Math.min(0.9, r + l / 100));
    const s = sankey(flow.host, { label: 'Users by acquisition channel to month-3 retention', links: chan.flatMap(([name, n], i) => [
      { source: name, target: 'Retained M3', value: Math.round(n * rate[i]!) }, { source: name, target: 'Churned', value: Math.round(n * (1 - rate[i]!)) }]) }, { features: [tooltip()] });
    d.add(f); d.add(h); d.add(a); d.add(s);
    fun.actions.append(tableToggle(f));
    heat.actions.append(tableToggle(h));
    adopt.actions.append(tableToggle(a));
    flow.actions.append(tableToggle(s));
    const rail = el('nav', 'sc25-rail', el('span', 'sc25-mark', 'mp'), el('span', 'sc25-rail-item', 'Boards'), el('span', 'sc25-rail-item sc25-rail-item--on', 'Retention'), el('span', 'sc25-rail-item', 'Funnels'), el('span', 'sc25-rail-item', 'Flows'));
    rail.setAttribute('aria-label', 'Project');
    const head = el('header', 'sc25-head', el('div', '', el('p', 'sc25-crumb', 'Acme Analytics / Growth board'), el('h1', 'sc25-title', 'Activation & Retention')), pills);
    inner.root.append(el('div', 'sc25-app', rail, el('main', 'sc25-main', head, el('div', 'sc25-grid', fun.root, heat.root, adopt.root, flow.root))));
    return d.run;
  });
}

const showcase: ShowcaseDefinition = {
  id: '25',
  title: 'Mixpanel — Funnel & Cohort Retention',
  lede: 'Where new users stall in onboarding, how each cohort retains, and which channels bring users who stay.',
  pages: [{ id: 'overview', title: 'Growth board', summary: 'Half of sign-ups send a first event; referrals retain best at month 3.', render: board }],
};
export default showcase;
