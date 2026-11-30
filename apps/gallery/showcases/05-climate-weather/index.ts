// Tier 2 · Small tweak. Default charts with a °C format, a comfort band annotation, and a warm/cool palette set by
// CSS tokens on the page wrapper (`.g-palette-weather` in style.css).
import { area, bar, cartesian, lollipop, tooltip } from 'axylo';
import { annotations, legend } from 'axylo/features/chrome';
import { disposer, el, grid, monthLabel, MONTHS, panel, split, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';

const X = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const HIGH = [6.1, 7.4, 11.2, 15.0, 19.3, 22.6, 25.1, 24.8, 20.9, 15.6, 10.1, 6.8];
const LOW = [0.8, 1.2, 3.6, 6.1, 9.8, 13.0, 15.2, 15.0, 12.1, 8.4, 4.3, 1.6];
const RAIN = [62, 49, 51, 54, 63, 52, 58, 60, 49, 64, 69, 66];
const degC = (v: number): string => `${v} °C`;

function normals(ctx: PageContext): () => void {
  const d = disposer();
  const temp = panel('Temperature normals', 'Average daily high and low, 1991–2020', 'tall');
  const rain = panel('Precipitation', 'Monthly total (mm) and rainy days');
  d.add(area(temp.host, { label: 'Average daily high and low (°C)', data: { x: X, series: [{ name: 'High', values: HIGH }, { name: 'Low', values: LOW }] }, xAxis: { format: monthLabel }, yAxis: { format: degC } }, {
    features: [tooltip(), legend(), annotations({ items: [{ kind: 'band', axis: 'y', from: 18, to: 24, label: 'Comfort range' }] })],
  }));
  d.add(cartesian(rain.host, { label: 'Precipitation and rainy days', layers: [
    { kind: 'bar', name: 'Rain (mm)', x: X, y: RAIN },
    { kind: 'line', name: 'Rainy days', x: X, y: [11, 9, 10, 9, 9, 8, 8, 8, 8, 10, 11, 11] },
  ] }, { features: [tooltip()] }));
  ctx.root.append(el('div', 'g-palette-weather', split(temp.root, rain.root)));
  return d.run;
}

function extremes(ctx: PageContext): () => void {
  const d = disposer();
  const rec = panel('Record highs and lows', '°C, by month');
  const sun = panel('Sunshine hours', 'Monthly average');
  d.add(bar(rec.host, { label: 'Record high and low by month (°C)', categories: [...MONTHS], series: [{ name: 'Record high', values: [15.2, 18.6, 23.4, 28.1, 32.0, 35.7, 38.4, 37.9, 33.1, 27.2, 20.4, 16.0] }, { name: 'Record low', values: [-14.6, -13.1, -8.2, -3.4, -0.6, 3.8, 6.9, 6.2, 1.9, -3.1, -8.8, -12.5] }] }, { features: [tooltip(), legend()] }));
  d.add(lollipop(sun.host, { label: 'Average sunshine hours by month', categories: [...MONTHS], values: [62, 83, 132, 178, 214, 228, 244, 226, 170, 118, 69, 52] }, { features: [tooltip()] }));
  ctx.root.append(el('div', 'g-palette-weather', grid(1, rec.root), grid(1, sun.root)));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '05',
  title: 'City Weather & Seasonal Normals',
  lede: 'A city climate page: what a typical year feels like, and how far the records stretch.',
  pages: [
    { id: 'normals', title: 'Temperature & precipitation', summary: 'Summer highs sit in the comfort band from June to August; rain is spread evenly through the year.', render: normals },
    { id: 'extremes', title: 'Monthly extremes', summary: 'Records span more than 50 °C between January and July.', render: extremes },
  ],
};
export default showcase;
