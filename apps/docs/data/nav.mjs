// The site's pages in the order a reader needs them. Each `page` is a file in apps/docs/pages without `.md`.
// The diagnostics pages per code are generated from data/diagnostics.mjs and are not listed here.
export const nav = [
  { section: 'Start', pages: [
    { page: 'index', label: 'Overview' },
    { page: 'getting-started', label: 'Getting started' },
    { page: 'data', label: 'Your data' },
  ] },
  { section: 'Chart types', pages: [
    { page: 'line', label: 'Line' },
    { page: 'area', label: 'Area' },
    { page: 'bar', label: 'Bar' },
    { page: 'histogram', label: 'Histogram' },
    { page: 'scatter', label: 'Scatter' },
    { page: 'donut', label: 'Donut' },
    { page: 'compact', label: 'Compact' },
  ] },
  { section: 'Cartesian and statistical', pages: [
    { page: 'pie', label: 'Pie' },
    { page: 'bubble', label: 'Bubble' },
    { page: 'candlestick', label: 'Candlestick' },
    { page: 'waterfall', label: 'Waterfall' },
    { page: 'lollipop', label: 'Lollipop' },
    { page: 'dumbbell', label: 'Dumbbell' },
    { page: 'slope', label: 'Slope' },
    { page: 'cartesian', label: 'Mixed layers' },
    { page: 'boxplot', label: 'Box plot' },
    { page: 'violin', label: 'Violin' },
    { page: 'ridgeline', label: 'Ridgeline' },
    { page: 'horizon', label: 'Horizon' },
  ] },
  { section: 'Grid and time', pages: [
    { page: 'heatmap', label: 'Heatmap' },
    { page: 'calendar', label: 'Calendar' },
  ] },
  { section: 'Polar and progress', pages: [
    { page: 'radar', label: 'Radar' },
    { page: 'polar-bar', label: 'Polar bar' },
    { page: 'gauge', label: 'Gauge' },
    { page: 'bullet', label: 'Bullet' },
    { page: 'funnel', label: 'Funnel' },
  ] },
  { section: 'Hierarchy, flow and network', pages: [
    { page: 'treemap', label: 'Treemap' },
    { page: 'sunburst', label: 'Sunburst' },
    { page: 'tree', label: 'Tree' },
    { page: 'sankey', label: 'Sankey' },
    { page: 'chord', label: 'Chord' },
    { page: 'graph', label: 'Network graph' },
    { page: 'parallel', label: 'Parallel coordinates' },
  ] },
  { section: 'Guides', pages: [
    { page: 'updating', label: 'Updating, streaming, zoom' },
    { page: 'diagnostics', label: 'Diagnostics' },
    { page: 'theming', label: 'Theming' },
    { page: 'accessibility', label: 'Accessibility' },
    { page: 'conformance', label: 'Conformance table' },
  ] },
  { section: 'Reference', pages: [
    { page: 'options', label: 'Options' },
    { page: 'migrate-chartjs', label: 'From Chart.js' },
    { page: 'migrate-recharts', label: 'From Recharts' },
    { page: 'stability', label: 'Stability and releases' },
  ] },
];

export const pages = nav.flatMap(group => group.pages);
