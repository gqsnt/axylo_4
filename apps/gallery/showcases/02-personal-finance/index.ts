// Tier 1 · Default. A household budget app: the charts are the plain two-argument calls, the page layout does the
// rest (a wide main chart with a breakdown beside it).
import { bar, donut, line } from 'axylo';
import { disposer, el, kpiStrip, panel, split, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';

const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'];
const INCOME = [4200, 4200, 4350, 4200, 4200, 4600];
const SPEND = [3610, 3380, 3920, 3550, 3470, 3820];
const SAVINGS = [5200, 5790, 6590, 7120, 7850, 8630];

function cashflow(ctx: PageContext): () => void {
  const d = disposer();
  const flow = panel('Income vs spending', 'USD per month, January–June', 'tall');
  const save = panel('Savings balance', 'USD at month end');
  d.add(bar(flow.host, { label: 'Income and spending (USD)', categories: M, series: [{ name: 'Income', values: INCOME }, { name: 'Spending', values: SPEND }] }));
  d.add(line(save.host, { label: 'Savings balance (USD)', data: { x: [1, 2, 3, 4, 5, 6], series: [{ name: 'Savings', values: SAVINGS }] } }));
  const k = kpiStrip([
    { label: 'Saved this half-year', value: '$3,430', delta: '+$780 in June', trend: 'up' },
    { label: 'Savings rate', value: '14%', delta: 'Goal 15%', trend: 'flat' },
  ]);
  ctx.root.append(k.root, split(flow.root, save.root));
  return d.run;
}

function categories(ctx: PageContext): () => void {
  const d = disposer();
  const where = panel('Where June’s money went', 'USD');
  const vs = panel('June vs 6-month average', 'USD per category', 'tall');
  const cats = ['Rent', 'Groceries', 'Transport', 'Dining out', 'Subscriptions', 'Other'];
  d.add(donut(where.host, { label: 'June spending by category', data: [{ label: 'Rent', value: 1450 }, { label: 'Groceries', value: 640 }, { label: 'Transport', value: 310 }, { label: 'Dining out', value: 520 }, { label: 'Subscriptions', value: 120 }, { label: 'Other', value: 780 }] }));
  d.add(bar(vs.host, { label: 'June vs average by category', categories: cats, series: [{ name: 'June', values: [1450, 640, 310, 520, 120, 780] }, { name: 'Average', values: [1450, 610, 290, 410, 118, 740] }] }));
  ctx.root.append(split(vs.root, where.root), el('p', 'g-note', 'Dining out ran $110 above average — the one category over budget.'));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '02',
  title: 'Personal Spending & Savings',
  lede: 'A clean consumer budgeting view: monthly cashflow, savings, and where the money went.',
  pages: [
    { id: 'cashflow', title: 'Monthly cashflow', summary: 'Income covers spending every month; savings grow by about $570 a month.', render: cashflow },
    { id: 'categories', title: 'Category breakdown', summary: 'Rent is the biggest line; dining out is the one over its average.', render: categories },
  ],
};
export default showcase;
