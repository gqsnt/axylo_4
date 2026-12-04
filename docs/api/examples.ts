// The vNext examples, type-checked against the package's real root entry point.
import { line, zoom, tooltip, stream, type LineOptions, type ShellChart, type LinePoint } from '../../packages/axylo/src/index';
import { syncCharts } from '../../packages/axylo/src/sync';
import { toCsv } from '../../packages/axylo/src/export';
import { line as leanLine } from '../../packages/axylo/src/charts/line';
import { interactive, legend, caption, sync } from '../../packages/axylo/src/features/external-css';

// --- the first chart: columns in, a chart out
declare const host: HTMLElement;
const options: LineOptions = { label: 'Monthly visitors', data: { x: [1, 2, 3, 4], series: [{ name: 'Visitors', values: [4210, 4685, 5302, 5127] }] } };
const chart = line(host, options);
chart.update({ ...options, label: 'Visitors' });
const off = chart.on('focus', reading => reading);
off();

// --- features are opt-in and typed on the handle
const zoomed = line(host, options, { features: [zoom(), tooltip()] });
zoomed.zoom.setDomain([1, 3]);
const stored: ShellChart<LineOptions, LinePoint> = chart;
syncCharts([stored, zoomed]).destroy();
toCsv(stored);
chart.destroy();

// --- external CSS for a chart with hover and a legend
// Link the stylesheet from 'axylo/style.css' (also published as 'axylo/axylo.css') in the host document.
// For an isolated ShadowRoot, link or adopt the same stylesheet in that root.
// Use 'axylo/charts/line' for the chart and 'axylo/features/external-css' for the features below.
declare const linkedHost: HTMLElement;
const styled = leanLine(host, options, {
  features: [...interactive(), legend(), caption('Monthly totals')],
});
const linked = leanLine(linkedHost, options);
const group = sync([styled, linked]);
styled.legend.setVisible(0, false);
group.destroy();
styled.destroy();
linked.destroy();

// --- performance: live data appends, it does not update
// stream({ keep }) holds the newest `keep` points in a sliding window. append() hands the chart only the
// new points; chart.update() re-reads every column, so calling it on each tick repeats work that is already done.
const live = line(host, options, { features: [stream({ keep: 600 })] });
// The window starts empty: seed it with the mounted points first, or the first append replaces them.
live.stream.appendBatch([1, 2, 3, 4], [[4210, 4685, 5302, 5127]]);
live.stream.append(5, 5240); // one x, then one y per series
live.stream.appendBatch([6, 7], [[5311, 5298]]); // several ticks that arrived together
live.destroy();

// --- performance: keep page CSS from widening dense lines
// A line with far more points than pixels is drawn one pixel wide, which browsers rasterise on a much faster
// path than a wide stroke. A page rule such as `.axylo-line { stroke-width: 2 }` wins over that and makes every
// repaint of a dense line slower, most of all on high-density screens. Style sparse lines only:
//   .axylo-line:not([data-axylo-dense]) { stroke-width: 2 }

// ===== mistakes that must not compile =====
// @ts-expect-error a selector is not an element
line('#chart', options);
// @ts-expect-error zoom is not on a chart mounted without the feature
chart.zoom.reset();
