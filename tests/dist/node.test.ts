/**
 * Spec DX8, the Node half, from the packed files in child processes started inside the fixtures (so Node,
 * not Vitest's resolver, finds the packages, and no test-runner globals are present):
 * - importing `axylo` without DOM globals does not throw and adds no globals (the `sideEffects` claim);
 * - all vNext root exports are present;
 * - calling a chart without a DOM element throws cleanly.
 */
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fixture, inside, nodeJson } from './paths';

interface Probe {
  domGlobals: string[];
  resolved: string;
  exports: string[];
  addedGlobals: string[];
  missingTarget: string | null;
}

const EXPECTED_ROOT_EXPORTS = [
  'area', 'areaDriver',
  'bar', 'barDriver',
  'boxplot', 'boxplotDriver',
  'bubble', 'bubbleDriver',
  'candlestick', 'candlestickDriver',
  'cartesian', 'cartesianDriver',
  'compact',
  'donut', 'donutDriver',
  'fromRows',
  'heatmap', 'heatmapDriver',
  'histogram', 'histogramDriver',
  'horizon', 'horizonDriver',
  'installStyles',
  'line', 'lineDriver',
  'mount',
  'pie', 'pieDriver',
  'ridgeline', 'ridgelineDriver',
  'scatter', 'scatterDriver',
  'stream',
  'styles',
  'sunburst', 'sunburstDriver',
  'time', 'timeAxis',
  'tooltip',
  'treemap', 'treemapDriver',
  'violin', 'violinDriver',
  'zoom',
  'waterfall', 'waterfallDriver',
  'lollipop', 'lollipopDriver',
  'dumbbell', 'dumbbellDriver',
  'slope', 'slopeDriver',
  'calendar', 'calendarDriver',
  'radar', 'radarDriver',
  'polarBar', 'polarBarDriver', 'rose',
  'gauge', 'gaugeDriver',
  'bullet', 'bulletDriver',
  'funnel', 'funnelDriver', 'pyramid',
  'sankey', 'sankeyDriver',
  'chord', 'chordDriver',
  'tree', 'dendrogram', 'icicle', 'treeDriver',
  'graph', 'graphDriver',
  'parallel', 'parallelDriver',
  'themeRiver',
].sort();

describe.each([[[]], [['--conditions=development']]] as const)('axylo in plain Node %j', conditions => {
  const probe = nodeJson<Probe>(fixture('npm'), [...conditions, 'node-import.mjs']);

  it('ran without DOM globals, from the packed file', () => {
    // Node itself has had a `navigator` global since v21; the DOM ones must be absent.
    expect(probe.domGlobals.filter(g => g !== 'navigator')).toEqual([]);
    expect(inside(fixture('npm', 'node_modules/axylo'), new URL(probe.resolved).pathname)).toBe(true);
  });

  it('exports the vNext chart functions, drivers, shell and features, and adds no globals on import', () => {
    expect(probe.exports).toEqual(EXPECTED_ROOT_EXPORTS);
    expect(probe.addedGlobals).toEqual([]);
  });

  it('exports line from the packed line-base subpath', () => {
    const probe = nodeJson<{ path: string; exports: string[] }>(fixture('npm'), [
      ...conditions, '--input-type=module', '--eval',
      `import * as chart from 'axylo/charts/line-base';
       console.log(JSON.stringify({ path: import.meta.resolve('axylo/charts/line-base'), exports: Object.keys(chart) }));`,
    ]);
    const flavour = conditions.length ? 'dev' : 'prod';
    const entry = fixture('npm', 'node_modules/axylo/dist', flavour, 'charts/line-base.js');
    expect(probe.path).toBe(pathToFileURL(entry).href);
    expect(probe.exports).toEqual(['line']);
  });

  it('a chart function called without a DOM element throws', () => {
    expect(probe.missingTarget).toBeTruthy();
  });
});
