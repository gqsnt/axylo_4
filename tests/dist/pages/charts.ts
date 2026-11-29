/**
 * The charts the CSP test pages draw: vNext line, area, bar, scatter, donut, and compact line,
 * with author text that looks like markup in labels and series/category names.
 */
export const IMG = '<img src=x onerror="window.__xss=(window.__xss||0)+1">';
export const SCRIPT = '<script>window.__xss=(window.__xss||0)+1</script>';

type Make = (target: HTMLElement, options: Record<string, unknown>, extra?: { features?: readonly unknown[] }) => {
  diagnostics: readonly { code: string; severity: string }[];
  openTable(): void;
  closeTable(): void;
};
export interface Library {
  line: Make;
  area: Make;
  bar: Make;
  scatter: Make;
  donut: Make;
  tooltip: () => unknown;
  styles: () => unknown;
}

const el = (id: string): HTMLElement => document.getElementById(id)!;
const xs = [1, 2, 3, 4, 5, 6, 7];
const lineData = {
  x: xs,
  series: [
    { name: 'Direct', values: [1200, 1350, 1410, 1650, 1710, 1860, 2100] },
    { name: IMG, values: [1600, 1750, 1810, 2050, 2110, 2260, 2500] },
  ],
};
const barData = {
  categories: ['North', SCRIPT, 'South', 'West'],
  series: [{ name: IMG, values: [182000, 151000, 97000, 120500] }],
};
const scatterSeries = [
  { name: 'Cached', x: [20, 45, 70, 95, 120], y: [80, 110, 130, 150, 180] },
  { name: SCRIPT, x: [32, 57, 82, 107, 132], y: [95, 125, 145, 170, 200] },
];
const donutData = [
  { label: IMG, value: 41.2 },
  { label: 'Firefox', value: 22.5 },
  { label: 'Safari', value: 19.8 },
  { label: 'Other', value: 16.5 },
];

export function makeCharts(A: Library, useStyles = false): void {
  const w = window as unknown as Record<string, unknown>;
  const baseFeatures = useStyles ? [A.styles(), A.tooltip()] : [A.tooltip()];
  const compactFeatures = useStyles ? [A.styles()] : [];
  const charts = [
    A.line(el('line'), { label: `Sessions ${IMG}`, data: lineData }, { features: baseFeatures }),
    A.area(el('area'), { label: `Stacked ${SCRIPT}`, data: lineData, stacked: true }, { features: baseFeatures }),
    A.bar(el('bar'), { label: `Revenue ${IMG}`, data: barData }, { features: baseFeatures }),
    A.scatter(el('scatter'), { label: `Latency ${SCRIPT}`, series: scatterSeries }, { features: baseFeatures }),
    A.donut(el('donut'), { label: `Browsers ${IMG}`, data: donutData }, { features: baseFeatures }),
    A.line(el('compact'), { label: `Compact ${IMG}`, data: { x: xs, series: [lineData.series[0]!] } }, compactFeatures.length ? { features: compactFeatures } : undefined),
  ];
  w.__charts = charts;
}
