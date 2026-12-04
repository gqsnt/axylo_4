/**
 * An application's use of the vNext exports, type-checked (strict) against the packed declarations only: the
 * fixture's tsconfig has no path mapping and no ambient types, so `axylo` resolves through the tarball's
 * `exports` "types" condition. The @ts-expect-error lines verify declarations did not collapse to `any`.
 */
import {
  area, bar, bubble, candlestick, cartesian, donut, fromRows, heatmap, histogram,
  line, mount, pie, scatter, stream, sunburst, time, tooltip, treemap, zoom,
} from 'axylo';
import type {
  Diagnostic, LineOptions, LinePoint, RowColumns, ShellChart, ShellChartBase,
} from 'axylo';

import { line as leanLine } from 'axylo/charts/line';
import { annotations, caption, interactive, legend, sync, title } from 'axylo/features/external-css';
import type { SyncGroup } from 'axylo/sync';

const host = document.createElement('div');
const lineData = { x: [1, 2, 3], series: [{ name: 'Direct', values: [31713, 30211, 32400] }] };

const options: LineOptions = { label: 'Daily sessions', data: lineData };
const chart = line(host, options, { features: [tooltip(), zoom(), stream()] as const });
// update takes the full driver options (strict rollback keeps the previous chart on rejection).
chart.update({ ...options, label: 'Sessions' });
chart.stream.append(4, 33100);
chart.zoom.setDomain([1, 3]);
const off: () => void = chart.on('focus', (detail: unknown) => {
  if (detail) console.log(detail);
});
off();
const current: readonly Diagnostic[] = chart.diagnostics();
const reading = chart.readout();
if (reading) console.log(reading.text);
chart.destroy();

const base: ShellChartBase<LineOptions, LinePoint> = line(host, options);
const full: ShellChart<LineOptions, LinePoint> = base;
full.resize();

area(host, { label: 'Area', data: lineData });
bar(host, { label: 'Bar', data: { categories: ['A', 'B'], series: [{ name: 'S', values: [10, 20] }] }, orientation: 'horizontal' });
histogram(host, { label: 'Hist', values: [1, 2, 2, 3, 4] });
scatter(host, { label: 'Scatter', series: [{ name: 'S', x: [1, 2], y: [3, 4] }] });
donut(host, { label: 'Donut', data: [{ label: 'Direct', value: 41 }, { label: 'Organic', value: 59 }] });
pie(host, { label: 'Pie', data: [{ label: 'Direct', value: 41 }, { label: 'Organic', value: 59 }] });
const tree = { label: 'Root', children: [{ label: 'A', value: 10 }, { label: 'B', value: 20 }] };
treemap(host, { label: 'Tree', data: tree });
sunburst(host, { label: 'Sun', data: tree });
cartesian(host, { label: 'Cart', layers: [{ kind: 'line', x: [1, 2], y: [1, 2] }] });
candlestick(host, { label: 'OHLC', x: [1, 2], open: [10, 11], high: [12, 13], low: [9, 10], close: [11, 12] });
heatmap(host, { label: 'Heat', values: [1, 2, 3, 4], cols: 2, rows: 2, xLabels: ['A', 'B'], yLabels: ['R1', 'R2'] });
bubble(host, { label: 'Bubble', series: [{ name: 'S', x: [1, 2], y: [3, 4], size: [5, 10] }] });

const rows: RowColumns = fromRows([{ d: 1, v: 10 }, { d: 2, v: 20 }], { x: 'd', y: 'v' });
line(host, { label: 'Rows', data: rows });
const timeAxisFeature = time({ timeZone: 'UTC', locale: 'en-GB' });
void mount;
void timeAxisFeature;

const styled = leanLine(host, options, {
  features: [...interactive(), legend(), title({ title: 'Sessions' }), caption('Daily totals'), annotations()],
});
styled.legend.toggle(0);
styled.title.setTitle('Sessions by day');
styled.annotations.set([{ kind: 'line', axis: 'x', value: 2 }]);
const group: SyncGroup = sync([base, styled]);
group.destroy();
styled.destroy();

// @ts-expect-error target must be an HTMLElement, not a CSS selector string
line('#sessions', options);
// @ts-expect-error missing required data property
line(host, { label: 'No data' });
// @ts-expect-error stacked does not exist on LineOptions
line(host, { label: 'Bad option', data: lineData, stacked: true });
// @ts-expect-error horizontal does not exist on DonutOptions
donut(host, { label: 'Bad donut', data: [{ label: 'A', value: 1 }], horizontal: true });
// @ts-expect-error update takes full options, not a partial patch
chart.update({ label: 'Partial' });
// @ts-expect-error 'bogus' is not a shell event
chart.on('bogus', () => {});
// @ts-expect-error fromRows field must be a key of the row
fromRows([{ d: 1, v: 10 }], { x: 'missing', y: 'v' });
// @ts-expect-error a plain chart without a fixed feature list promises no stream capability
base.stream.append(1, 2);

export { current };
