// The vNext examples, type-checked against the package's real root entry point.
import { line, zoom, tooltip, type LineOptions, type ShellChart, type LinePoint } from '../../packages/axylo/src/index';
import { syncCharts } from '../../packages/axylo/src/sync';
import { toCsv } from '../../packages/axylo/src/export';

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

// ===== mistakes that must not compile =====
// @ts-expect-error a selector is not an element
line('#chart', options);
// @ts-expect-error zoom is not on a chart mounted without the feature
chart.zoom.reset();
