import {
  dendrogram,
  heatmap,
  histogram,
  lollipop,
  scatter,
  type HeatmapCell,
  type KeyboardReading,
} from 'axylo';
import { brush } from 'axylo/features/brush';
import { interactive } from 'axylo/features/interactive';
import { normalSample } from '../../data/datasets.ts';
import { round } from '../../data/rng.ts';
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

const shifts = ['Day', 'Swing', 'Night'];
const labels = ['Too thin', 'Too thick', 'Low force', 'High force'];
const countPerShift = 120;
const totalPerLine = shifts.length * countPerShift;
const minThickness = 1.16;
const maxThickness = 1.24;
const minForce = 37;
const maxForce = 55;
const lines = [
  { value: 'a', label: 'Line A', force: 45, bias: -0.004 },
  { value: 'b', label: 'Line B', force: 49, bias: 0.011 },
  { value: 'c', label: 'Line C', force: 43, bias: -0.015 },
];
const samples = lines.map((line, i) => {
  const force = normalSample(totalPerLine, line.force, 3.6, 809 + i);
  const residual = normalSample(totalPerLine, 0, 16, 829 + i);
  const thickness = new Float64Array(totalPerLine);
  const faults = new Uint8Array(totalPerLine);
  for (let p = 0; p < totalPerLine; p++) {
    const shift = Math.floor(p / countPerShift);
    force[p] = round(force[p]! + shift * 0.7, 1);
    thickness[p] = round(
      1.2 + (force[p]! - 46) * 0.003 + line.bias - shift * 0.005 + residual[p]! / 1000,
      3,
    );
    const t = thickness[p]!;
    const f = force[p]!;
    faults[p] =
      t < minThickness ? 1 : t > maxThickness ? 2 : f < minForce ? 3 : f > maxForce ? 4 : 0;
  }
  return { ...line, force, thickness, faults };
});

const filters = (ctx: PageContext) => filterRow(filterBar(ctx, 'line', 'Press line', lines));
const scopedLines = (ctx: PageContext) => {
  const selected = samples.find((line) => line.value === ctx.filter.line);
  return selected ? [selected] : samples;
};
const millimetres = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });

function measurements(ctx: PageContext): () => void {
  const onCleanup = disposer();
  const cloud = panel(
    'Press force and finished thickness',
    'Each dot is one part · drag a rectangle to filter the histogram',
    'tall',
  );
  const shape = panel(
    'Finished thickness distribution',
    'Millimetres for the same parts as the scatter selection',
  );
  const kpis = kpiStrip([]);
  const scope = scopedLines(ctx);
  ctx.root.append(filters(ctx), kpis.root, grid(1, cloud.root, shape.root));

  const histogramOptions = (values: Float64Array) => ({
    label: 'Distribution of part thickness',
    values,
    bins: 16,
    xAxis: { label: 'Thickness (mm)', format: millimetres.format },
    yAxis: { label: 'Parts', format: fmt.int.format },
  });
  const chart = histogram(shape.host, histogramOptions(new Float64Array()));
  const points = scatter(
    cloud.host,
    {
      label: 'Press force in kilonewtons and part thickness in millimetres',
      series: scope.map((line) => ({
        name: line.label,
        x: line.force,
        y: line.thickness,
        radius: 3,
        opacity: 0.55,
      })),
      xAxis: { label: 'Press force (kN)' },
      yAxis: { label: 'Thickness (mm)', format: millimetres.format },
    },
    { features: [...interactive(), brush({ axis: 'xy' })] },
  );

  const refresh = (range: ReturnType<typeof points.brush.range>) => {
    const result = new Float64Array(scope.length * totalPerLine);
    const [x0, x1] = range?.x ?? [-Infinity, Infinity];
    const [y0, y1] = range?.y ?? [-Infinity, Infinity];
    let size = 0;
    let flagged = 0;
    for (const line of scope) {
      for (let i = 0; i < totalPerLine; i++) {
        const x = line.force[i]!;
        const y = line.thickness[i]!;
        if (x < x0 || x > x1 || y < y0 || y > y1) continue;
        result[size++] = y;
        if (line.faults[i]) flagged++;
      }
    }
    chart.update(histogramOptions(result.subarray(0, size)));
    kpis.set([
      { label: 'Parts in view', value: fmt.int.format(size) },
      { label: 'Flag rate', value: size ? fmt.pct.format(flagged / size) : '—' },
      { label: 'Thickness specification', value: `${minThickness}–${maxThickness} mm` },
    ]);
    shape.status.textContent = !size
      ? 'No parts inside the selected force and thickness ranges.'
      : range
        ? `${fmt.int.format(size)} parts in the selection`
        : 'All measured parts in the active line scope';
  };
  refresh(null);
  cloud.actions.append(actionButton('Clear selection', () => points.brush.clear()));

  onCleanup.add(chart);
  onCleanup.add(points);
  onCleanup.add(points.brush.onRange(refresh));
  return onCleanup.run;
}

function defectCounts(scope: readonly (typeof samples)[number][], shift?: number): Uint32Array {
  const counts = new Uint32Array(labels.length);
  const start = shift === undefined ? 0 : shift * countPerShift;
  const end = shift === undefined ? totalPerLine : start + countPerShift;
  for (const line of scope) {
    for (let i = start; i < end; i++) {
      const reason = line.faults[i]!;
      if (reason) counts[reason - 1] = counts[reason - 1]! + 1;
    }
  }
  return counts;
}

function defects(ctx: PageContext): () => void {
  const onCleanup = disposer();
  const scope = scopedLines(ctx);
  const overview = panel(
    'Flag rate by line and shift',
    'Percent of parts flagged · hover to preview or press Enter on a focused cell to keep its details',
  );
  const counts = panel(
    'Parts flagged by first reason',
    'One reason per part · thickness is checked before force',
  );
  const investigation = panel(
    'Inspection taxonomy',
    'The same counts grouped by dimension and direction',
  );
  ctx.root.append(filters(ctx), grid(1, overview.root), grid(2, counts.root, investigation.root));

  const rate = heatmap(overview.host, {
    label: 'Percentage of parts flagged at inspection',
    xLabels: shifts,
    yLabels: scope.map((line) => line.label),
    values: Float64Array.from(
      scope.flatMap((line) =>
        shifts.map((_, shift) =>
          round((100 * defectCounts([line], shift).reduce((a, b) => a + b, 0)) / countPerShift, 1),
        ),
      ),
    ),
    color: { domain: [0, 50] },
    showValues: true,
  });
  const allCounts = defectCounts(scope);
  const lollipopOptions = (values: Uint32Array) => ({
    label: 'Flagged part count by reason',
    categories: labels,
    values,
    orientation: 'horizontal' as const,
    yAxis: { label: 'Flagged parts', format: fmt.int.format },
  });
  const hierarchyOptions = (values: Uint32Array) => ({
    label: 'Flag counts grouped by inspection measurement',
    orientation: 'horizontal' as const,
    data: {
      id: 'flags',
      label: 'Flagged parts',
      children: [
        {
          id: 'thickness',
          label: 'Thickness',
          children: [
            { id: 'thin', label: 'Too thin', value: values[0]! },
            { id: 'thick', label: 'Too thick', value: values[1]! },
          ],
        },
        {
          id: 'force',
          label: 'Press force',
          children: [
            { id: 'low-force', label: 'Low force', value: values[2]! },
            { id: 'high-force', label: 'High force', value: values[3]! },
          ],
        },
      ],
    },
  });
  const reasons = lollipop(counts.host, lollipopOptions(allCounts));
  const hierarchy = dendrogram(investigation.host, hierarchyOptions(allCounts));
  const summarize = (values: Uint32Array, scopeLabel: string, n: number) => {
    const flagged = values.reduce((a, b) => a + b, 0);
    counts.status.textContent = `${scopeLabel} · ${fmt.int.format(flagged)} of ${fmt.int.format(n)} parts flagged`;
  };
  let selected: HeatmapCell | undefined;
  let shown = -1;
  const showDetails = (cell?: HeatmapCell) => {
    const index = cell ? cell.row * shifts.length + cell.col : -1;
    if (shown === index) return;
    shown = index;
    const values = cell ? defectCounts([scope[cell.row]!], cell.col) : allCounts;
    reasons.update(lollipopOptions(values));
    hierarchy.update(hierarchyOptions(values));
    if (cell) summarize(values, `${cell.rowLabel} · ${cell.colLabel}`, countPerShift);
    else summarize(values, 'All shifts', scope.length * totalPerLine);
  };
  counts.actions.append(
    actionButton('Show all shifts', () => {
      selected = undefined;
      showDetails();
    }),
  );
  summarize(allCounts, 'All shifts', scope.length * totalPerLine);

  onCleanup.add(rate);
  onCleanup.add(reasons);
  onCleanup.add(hierarchy);
  onCleanup.add(
    rate.on('select', (detail) => {
      selected = detail ? rate.readout()?.point : undefined;
      showDetails(selected);
    }),
  );
  onCleanup.add(
    rate.on('hover', (detail) => {
      const reading = detail as KeyboardReading<HeatmapCell> | null;
      showDetails(reading?.point ?? selected);
    }),
  );
  return onCleanup.run;
}

export default {
  id: '08',
  title: 'Factory Quality',
  lede: 'Compare press settings, dimensional inspection and defect patterns across three production lines.',
  pages: [
    {
      id: 'measurements',
      title: 'Process measurements',
      summary:
        'Brush for parts within a force and thickness range and compare their distribution with the full sample.',
      render: (ctx) => remountOnFilter(ctx, measurements),
    },
    {
      id: 'defects',
      title: 'Defect review',
      summary:
        'Find shifts with high flag rates and trace those flags back to the inspection limits.',
      render: (ctx) => remountOnFilter(ctx, defects),
    },
  ],
} satisfies ShowcaseDefinition;
