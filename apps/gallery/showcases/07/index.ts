import { bar, donut, slope, treemap } from 'axylo';
import { geoBubble } from '@axylo/geo';
import { legend } from 'axylo/features/chrome';
import { interactive } from 'axylo/features/interactive';
import { TOPOLOGY, TOPOLOGY_OPTIONS } from '../../data/geo-topology.ts';
import { rng } from '../../data/rng.ts';
import {
  actionButton,
  disposer,
  filterBar,
  filterRow,
  fmt,
  grid,
  kpiStrip,
  panel,
  remountOnFilter,
  type PageContext,
  type ShowcaseDefinition,
} from '../../shell/kit.ts';

const markets = [
  { value: 'NW', label: 'West' },
  { value: 'NC', label: 'Central' },
  { value: 'NE', label: 'East' },
];

const departments = [
  {
    value: 'home',
    label: 'Home',
    products: ['Kitchen', 'Textiles', 'Storage'],
    price: 66,
    growth: 1.12,
  },
  {
    value: 'outdoor',
    label: 'Outdoor',
    products: ['Garden', 'Camping', 'Grills'],
    price: 92,
    growth: 1.43,
  },
  {
    value: 'tech',
    label: 'Tech',
    products: ['Audio', 'Charging', 'Accessories'],
    price: 108,
    growth: 0.87,
  },
];
const quarters = ['Q1', 'Q2'];
const seriesColor = (index: number) =>
  `var(--axylo-series-${index + 1}, var(--axylo-default-series-${index + 1}, currentColor))`;
const sales = markets.map((market, m) => {
  const next = rng(709 + m);
  return {
    ...market,
    departments: departments.map((department, d) => ({
      ...department,
      products: department.products.map((name, p) => {
        const q1 = Math.round(650 + m * 170 + d * 220 + p * 90 + 260 * next());
        const q2 = Math.round(q1 * (department.growth + 0.11 * (next() - 0.5)));
        const price = department.price + p * 17;
        return { name, orders: [q1, q2], revenue: [q1 * price, q2 * price] };
      }),
    })),
  };
});
const filters = (ctx: PageContext) => filterRow(filterBar(ctx, 'market', 'Market', markets));
const activeMarkets = (ctx: PageContext) => {
  const market = sales.find((item) => item.value === ctx.filter.market);
  return market ? [market] : sales;
};
const departmentTotal = (
  market: (typeof sales)[number],
  d: number,
  quarter: number,
  field: 'orders' | 'revenue',
) =>
  market.departments[d]!.products.reduce((total, product) => total + product[field][quarter]!, 0);

function footprint(ctx: PageContext): () => void {
  const onCleanup = disposer();
  const scope = activeMarkets(ctx);
  const locations = panel('Order footprint', 'Bubble area compares Q2 orders across shown markets');
  const comparison = panel(
    'Orders by market and department',
    'Toggle departments in the legend to update both views',
  );
  const kpis = kpiStrip([]);
  ctx.root.append(filters(ctx), kpis.root, grid(2, locations.root, comparison.root));

  const visible = departments.map(() => true);
  const totals = () =>
    scope.map((market) =>
      departments.reduce(
        (total, _, d) => total + (visible[d] ? departmentTotal(market, d, 1, 'orders') : 0),
        0,
      ),
    );
  const mapOptions = () => {
    const orders = totals();
    return {
      label: 'Q2 order volumes by market',
      topology: TOPOLOGY,
      topologyOptions: TOPOLOGY_OPTIONS,
      valueLabel: 'Orders',
      formatValue: fmt.int.format,
      data: scope.flatMap((market, i) =>
        orders[i]! > 0 ? [{ id: market.value, name: market.label, value: orders[i]! }] : [],
      ),
    };
  };
  const map = geoBubble(locations.host, mapOptions());
  const reportScope = () => {
    const orders = totals();
    kpis.set([
      { label: 'Active market scope', value: scope.length === 1 ? scope[0]!.label : 'All markets' },
      { label: 'Q2 orders', value: fmt.int.format(orders.reduce((a, b) => a + b, 0)) },
      {
        label: 'Departments shown',
        value: `${visible.filter(Boolean).length} / ${departments.length}`,
      },
    ]);
    locations.status.textContent = visible.some(Boolean)
      ? ''
      : 'Show a department in the legend to restore the map bubbles.';
  };
  const grouped = bar(
    comparison.host,
    {
      label: 'Q2 order totals by market and merchandise department',
      categories: scope.map((market) => market.label),
      series: departments.map((department, d) => ({
        name: department.label,
        values: scope.map((market) => departmentTotal(market, d, 1, 'orders')),
      })),
      yAxis: { label: 'Orders', format: fmt.int.format },
    },
    {
      features: [
        ...interactive(),
        legend({
          label: 'Departments included in order counts',
          onToggle(index, shown) {
            visible[index] = shown;
            map.update(mapOptions());
            reportScope();
          },
        }),
      ],
    },
  );
  reportScope();

  onCleanup.add(map);
  onCleanup.add(grouped);
  return onCleanup.run;
}

function merchandise(ctx: PageContext): () => void {
  const onCleanup = disposer();
  const scope = activeMarkets(ctx);
  const treePanel = panel(
    'Net sales by product family',
    'Tiles show Q2 sales within departments',
    'tall',
  );
  const ring = panel(
    'Department revenue share',
    'Share of Q2 net sales in the active market · focus and press Enter to filter tiles',
  );
  const slices = departments.map((department, d) => ({
    label: department.label,
    value: scope.reduce((sum, market) => sum + departmentTotal(market, d, 1, 'revenue'), 0),
    color: seriesColor(d),
  }));
  const nodes = departments.map((department, d) => ({
    id: department.value,
    label: department.label,
    children: department.products.map((product, p) => ({
      id: `${department.value}-${p}`,
      label: product,
      value: scope.reduce(
        (sum, market) => sum + market.departments[d]!.products[p]!.revenue[1]!,
        0,
      ),
    })),
  }));
  const treeOptions = (department?: string) => ({
    label: 'Q2 net sales by product family',
    data: {
      id: 'merchandise',
      label: 'Net sales',
      children: department ? nodes.filter((node) => node.id === department) : nodes,
    },
  });
  ctx.root.append(filters(ctx), grid(2, treePanel.root, ring.root));

  const tiles = treemap(treePanel.host, treeOptions());
  const share = donut(ring.host, { label: 'Q2 net sales share by department', data: slices });
  let selected: (typeof departments)[number] | undefined;
  const applyDepartment = (department?: (typeof departments)[number]) => {
    selected = department;
    tiles.update(treeOptions(department?.value));
    treePanel.status.textContent = department
      ? `${department.label} product families`
      : 'All departments';
    for (const [i, button] of departmentButtons.entries()) {
      button.setAttribute('aria-pressed', String(departments[i] === department));
    }
    allDepartments.disabled = !department;
  };
  const departmentButtons = departments.map((department) =>
    actionButton(
      department.label,
      () => applyDepartment(department === selected ? undefined : department),
      false,
    ),
  );
  ring.actions.append(...departmentButtons);
  const allDepartments = actionButton('Show all departments', () => applyDepartment());
  treePanel.actions.append(allDepartments);
  allDepartments.disabled = true;
  treePanel.status.textContent = 'All departments';
  onCleanup.add(tiles);
  onCleanup.add(share);
  onCleanup.add(
    share.on('select', (detail) => {
      const name = detail ? share.readout()?.point.label : undefined;
      const item = departments.find((department) => department.label === name);
      if (item) applyDepartment(item === selected ? undefined : item);
    }),
  );
  return onCleanup.run;
}

function trends(ctx: PageContext): () => void {
  const onCleanup = disposer();
  const scope = activeMarkets(ctx);
  const change = panel(
    'Quarter-over-quarter net sales',
    'Department revenue in USD · focus a quarter to compare its mix',
  );
  const mix = panel('Quarterly revenue mix', 'Share of the active quarter’s net sales');
  const breakdown = departments.map((department, d) => ({
    name: department.label,
    color: seriesColor(d),
    values: quarters.map((_, q) =>
      scope.reduce((sum, market) => sum + departmentTotal(market, d, q, 'revenue'), 0),
    ),
  }));
  ctx.root.append(filters(ctx), grid(2, change.root, mix.root));

  const trajectory = slope(change.host, {
    label: 'Revenue from Q1 to Q2 by department',
    columns: quarters,
    series: breakdown,
    yAxis: { label: 'Net sales (USD)', format: fmt.money.format },
  });
  const mixOptions = (quarter: number) => ({
    label: `${quarters[quarter]} net sales share`,
    data: breakdown.map((department) => ({
      label: department.name,
      value: department.values[quarter]!,
      color: department.color,
    })),
  });
  let current = 1;
  const composition = donut(mix.host, mixOptions(current));
  const switchQuarter = (quarter: number) => {
    if (quarter !== current) {
      current = quarter;
      composition.update(mixOptions(current));
    }
    mix.status.textContent = `${quarters[current]} · ${fmt.money.format(breakdown.reduce((sum, department) => sum + department.values[current]!, 0))} net sales`;
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === current)));
  };
  const buttons = quarters.map((quarter, i) => actionButton(quarter, () => switchQuarter(i)));
  mix.actions.append(...buttons);
  switchQuarter(current);

  onCleanup.add(trajectory);
  onCleanup.add(composition);
  onCleanup.add(
    trajectory.on('focus', () => {
      const point = trajectory.readout()?.point;
      if (point) switchQuarter(point.columnIndex);
    }),
  );
  return onCleanup.run;
}

export default {
  id: '07',
  title: 'Retail Trading',
  lede: 'See where orders land, which product families contribute sales and how department performance changes by quarter.',
  pages: [
    {
      id: 'footprint',
      title: 'Order footprint',
      summary:
        'Compare market order volumes. The department legend filters the map and updates the order total.',
      render: (ctx) => remountOnFilter(ctx, footprint),
    },
    {
      id: 'merchandise',
      title: 'Merchandise mix',
      summary: 'Compare Q2 sales across departments and inspect individual product families.',
      render: (ctx) => remountOnFilter(ctx, merchandise),
    },
    {
      id: 'trends',
      title: 'Quarterly trading',
      summary: 'Compare changes in department revenue and inspect each quarter’s revenue mix.',
      render: (ctx) => remountOnFilter(ctx, trends),
    },
  ],
} satisfies ShowcaseDefinition;
