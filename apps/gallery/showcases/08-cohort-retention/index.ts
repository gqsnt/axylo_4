// Tier 3 · Medium. A shared `segment` filter (kept in the URL, so it survives page switches and deep links) drives
// both pages; every chart offers its accessible data table.
import { bar, heatmap, line, slope, tooltip } from 'axylo';
import { legend } from 'axylo/features/chrome';
import { disposer, filterBar, filterRow, grid, panel, remountOnFilter, split, tableToggle, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';

const SEGMENTS = [{ value: 'smb', label: 'SMB' }, { value: 'mid', label: 'Mid-market' }, { value: 'ent', label: 'Enterprise' }] as const;
const LIFT: Readonly<Record<string, number>> = { smb: -6, mid: 0, ent: 9 };
const COHORTS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'];
const MONTHS_SINCE = ['M0', 'M1', 'M2', 'M3', 'M4', 'M5'];

const lift = (ctx: PageContext): number => LIFT[ctx.filter.segment ?? ''] ?? 0;
const clamp = (v: number): number => Math.max(0, Math.min(100, Math.round(v)));
// Retention after m months: 100 at M0, then a decaying curve that improves slightly for newer cohorts.
const retention = (c: number, m: number, l: number): number => (m === 0 ? 100 : clamp(100 * (0.42 + 0.004 * c + l / 100) + 58 * Math.exp(-m / 1.4) - 3 * m));

function cohorts(ctx: PageContext): () => void {
  return remountOnFilter(ctx, inner => {
    const d = disposer();
    const l = lift(inner);
    const heat = panel('Monthly cohort retention', 'Percent of each sign-up cohort still active', 'tall');
    const curve = panel('Retention curve', 'Average across cohorts');
    const vals: number[] = [];
    for (let c = 0; c < 6; c++) for (let m = 0; m < 6; m++) vals.push(m <= 5 - c ? retention(c, m, l) : Number.NaN);
    const h = heatmap(heat.host, { label: 'Cohort retention (%)', rows: 6, cols: 6, xLabels: MONTHS_SINCE, yLabels: COHORTS, values: vals }, { features: [tooltip()] });
    const avg = MONTHS_SINCE.map((_, m) => retention(2, m, l));
    const c = line(curve.host, { label: 'Average retention (%)', data: { x: [0, 1, 2, 3, 4, 5], series: [{ name: 'Retention', values: avg }] }, xFormat: (v: number) => `M${v}`, yFormat: (v: number) => `${v}%` }, { features: [tooltip()] });
    d.add(h); d.add(c);
    heat.actions.append(tableToggle(h));
    curve.actions.append(tableToggle(c));
    inner.root.append(filterRow(filterBar(inner, 'segment', 'Segment', SEGMENTS)), split(heat.root, curve.root));
    return d.run;
  });
}

function adoption(ctx: PageContext): () => void {
  return remountOnFilter(ctx, inner => {
    const d = disposer();
    const l = lift(inner);
    const feat = panel('Feature adoption', 'Percent of active accounts using each feature');
    const change = panel('Before vs after onboarding redesign', 'Weekly active usage, %');
    const features = ['Dashboards', 'Alerts', 'Exports', 'API', 'SSO'];
    const base = [78, 54, 41, 22, 12];
    const b = bar(feat.host, { label: 'Feature adoption (%)', categories: features, series: [{ name: 'Adoption', values: base.map((v, i) => clamp(v + l * (i + 1) * 0.4)) }] }, { features: [tooltip()] });
    const s = slope(change.host, { label: 'Usage before vs after redesign (%)', columns: ['Before', 'After'], series: features.map((f, i) => ({ name: f, values: [clamp(base[i]! - 8 + l * 0.3), clamp(base[i]! + l * 0.5)] })) }, { features: [tooltip(), legend()] });
    d.add(b); d.add(s);
    feat.actions.append(tableToggle(b));
    change.actions.append(tableToggle(s));
    inner.root.append(filterRow(filterBar(inner, 'segment', 'Segment', SEGMENTS)), grid(2, feat.root, change.root));
    return d.run;
  });
}

const showcase: ShowcaseDefinition = {
  id: '08',
  title: 'Customer Retention & Usage',
  lede: 'How long customers stay, and which features keep them — filtered by segment across both pages.',
  pages: [
    { id: 'cohorts', title: 'Monthly cohorts', summary: 'Newer cohorts retain a little better; Enterprise holds above 60% after five months.', render: cohorts },
    { id: 'adoption', title: 'Feature adoption', summary: 'Every core feature gained usage after the onboarding redesign.', render: adoption },
  ],
};
export default showcase;
