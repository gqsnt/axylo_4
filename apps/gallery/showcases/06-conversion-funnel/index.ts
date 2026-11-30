// Tier 2 · Small tweak. A checkout funnel, a device split and a daily conversion line with a `%` format and a
// target annotation: the default charts plus one or two options each.
import { bar, funnel, line, tooltip } from 'axylo';
import { annotations } from 'axylo/features/chrome';
import { disposer, grid, kpiStrip, panel, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';

const DAYS = Array.from({ length: 28 }, (_, i) => i + 1);
const RATE = DAYS.map(d => Math.round((2.6 + 0.02 * d + 0.25 * Math.sin(d / 2.2) + (d >= 22 ? 0.35 : 0)) * 100) / 100);
const pct = (v: number): string => `${v}%`;

function checkout(ctx: PageContext): () => void {
  const d = disposer();
  const f = panel('Checkout drop-off', 'Sessions reaching each step, last 28 days', 'tall');
  const dev = panel('Conversion by device', 'Percent of sessions that purchase');
  const daily = panel('Daily conversion rate', 'New one-page checkout shipped on day 22');
  d.add(funnel(f.host, { label: 'Checkout funnel', stages: [{ name: 'Product page', value: 184000 }, { name: 'Add to cart', value: 41200 }, { name: 'Checkout', value: 18900 }, { name: 'Payment', value: 7400 }, { name: 'Order placed', value: 5520 }] }, { features: [tooltip()] }));
  d.add(bar(dev.host, { label: 'Conversion rate by device (%)', categories: ['Desktop', 'Tablet', 'Mobile', 'App'], series: [{ name: 'Conversion', values: [4.1, 3.2, 2.1, 5.6] }] }, { features: [tooltip()] }));
  d.add(line(daily.host, { label: 'Daily conversion rate (%)', data: { x: DAYS, series: [{ name: 'Conversion', values: RATE }] }, xFormat: (v: number) => `Day ${v}`, yFormat: pct }, {
    features: [tooltip(), annotations({ items: [{ kind: 'line', axis: 'y', value: 3.0, label: 'Target 3%' }, { kind: 'line', axis: 'x', value: 22, label: 'One-page checkout' }] })],
  }));
  const k = kpiStrip([
    { label: 'Orders', value: '5,520', delta: '+12% vs prior 28 days', trend: 'up' },
    { label: 'Cart → order', value: '13.4%', delta: '+1.1 pts', trend: 'up' },
    { label: 'Payment drop-off', value: '25.4%', delta: 'Largest single leak', trend: 'down' },
  ]);
  ctx.root.append(k.root, grid(2, f.root, dev.root), grid(1, daily.root));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '06',
  title: 'E-Commerce Checkout Funnel',
  lede: 'Where shoppers leave checkout, which devices convert, and whether the new flow moved the needle.',
  pages: [{ id: 'checkout', title: 'Checkout performance', summary: 'Most shoppers leave before the cart; the new checkout lifted daily conversion over the 3% target.', render: checkout }],
};
export default showcase;
