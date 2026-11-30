// NASA / IPCC style climate report: slate hero, red/blue warming palette, temperature anomaly line with the 1.5 °C
// Paris threshold, decade bars and a monthly anomaly heatmap read as warming stripes. Data are deterministic.
import './style.css';
import { line } from 'axylo/charts/line';
import { bar } from 'axylo/charts/bar';
import { heatmap } from 'axylo/charts/heatmap';
import { annotations } from 'axylo/features/chrome';
import { tooltip } from 'axylo/features/tooltip';
import { disposer, el, MONTHS, type ShowcaseDefinition } from '../../shell/kit.ts';

const YEARS = Float64Array.from({ length: 145 }, (_, i) => 1880 + i);
// Smooth warming curve relative to 1850–1900, with a deterministic wobble standing in for ENSO.
const anomaly = Float64Array.from(YEARS, (y, i) => Math.round((-0.05 + 1.3 * ((y - 1880) / 144) ** 2.6 + 0.12 * Math.sin(i * 1.7) + 0.06 * Math.sin(i * 0.43)) * 100) / 100);
const DECADES = ['1950s', '1960s', '1970s', '1980s', '1990s', '2000s', '2010s', '2020s'];
const decadeMeans = DECADES.map((_, k) => { const start = 70 + k * 10; let s = 0, n = 0; for (let i = start; i < Math.min(start + 10, YEARS.length); i++) { s += anomaly[i]!; n++; } return Math.round((s / n) * 100) / 100; });
const HEAT_YEARS = Array.from({ length: 25 }, (_, i) => String(2000 + i));
const heatValues = Float64Array.from({ length: 25 * 12 }, (_, k) => { const r = Math.floor(k / 12), c = k % 12; return Math.round((anomaly[120 + r]! + 0.15 * Math.sin(c / 1.9 + r) ) * 100) / 100; });

const showcase: ShowcaseDefinition = {
  id: '15',
  title: 'NASA / IPCC — Global Temperature & CO2',
  lede: 'A scientific climate report: global surface temperature anomaly, decadal means and monthly warming stripes.',
  pages: [{
    id: 'report',
    title: 'Global temperature',
    summary: 'Global Temperature & CO2',
    render(ctx) {
      const d = disposer();
      ctx.root.classList.add('sc-15');
      const lineHost = el('div', 'sc15-host sc15-host--tall');
      const barHost = el('div', 'sc15-host');
      const heatHost = el('div', 'sc15-host sc15-host--heat');
      d.add(line(lineHost, {
        label: 'Global surface temperature anomaly vs 1850–1900 (°C)',
        data: { x: YEARS, series: [{ name: 'Annual anomaly', values: anomaly, color: '#d73027' }] },
        xFormat: v => String(Math.round(v)), yFormat: v => `${v >= 0 ? '+' : ''}${v.toFixed(2)} °C`,
      }, { features: [tooltip(), annotations({ items: [
        { kind: 'line', axis: 'y', value: 1.5, label: 'Paris Agreement 1.5 °C', color: '#b2182b' },
        { kind: 'line', axis: 'y', value: 0, label: 'Pre-industrial baseline', color: '#4575b4' },
        { kind: 'point', x: 2024, y: anomaly[144]!, label: `2024: +${anomaly[144]!.toFixed(2)} °C` },
      ] })] }));
      d.add(bar(barHost, { label: 'Mean anomaly by decade (°C)', categories: DECADES, series: [{ name: 'Decade mean', values: decadeMeans, color: '#d73027' }], yAxis: { format: (v: number) => `${v.toFixed(1)} °C` } }));
      d.add(heatmap(heatHost, {
        label: 'Monthly temperature anomaly, 2000–2024 (°C)', values: heatValues, cols: 12, rows: 25, xLabels: [...MONTHS], yLabels: HEAT_YEARS,
        color: { scheme: 'diverging', mid: 0.75, stops: ['#4575b4', '#91bfdb', '#e0f3f8', '#fee090', '#fc8d59', '#d73027'] },
      }, { features: [tooltip()] }));
      const fact = (value: string, label: string) => el('div', 'sc15-fact', el('span', 'sc15-fact-value', value), el('span', 'sc15-fact-label', label));
      ctx.root.append(
        el('header', 'sc15-hero',
          el('p', 'sc15-agency', 'NASA Earth Science · Vital Signs of the Planet'),
          el('h1', 'sc15-title', 'Global Temperature'),
          el('p', 'sc15-lede', 'Earth’s average surface temperature has risen by about 1.3 °C since the late 19th century. The last ten years are the warmest on record.'),
          el('div', 'sc15-facts', fact(`+${anomaly[144]!.toFixed(2)} °C`, '2024 anomaly vs 1850–1900'), fact('10 of 10', 'warmest years since 2015'), fact('424 ppm', 'atmospheric CO₂, 2024'))),
        el('main', 'sc15-main',
          el('section', 'sc15-panel', el('h2', 'sc15-h2', 'Temperature anomaly, 1880–2024'), el('p', 'sc15-note', 'Annual global mean, land and ocean combined.'), lineHost),
          el('div', 'sc15-pair',
            el('section', 'sc15-panel', el('h2', 'sc15-h2', 'Each decade warmer than the last'), barHost),
            el('section', 'sc15-panel', el('h2', 'sc15-h2', 'Warming stripes, by month'), el('p', 'sc15-note', 'Blue cooler, red warmer than the 25-year mean.'), heatHost)),
          el('p', 'sc15-source', 'Source: GISTEMP v4 / IPCC AR6 WG1 (synthetic sample for demonstration).'),
        ),
      );
      return () => d.run();
    },
  }],
};
export default showcase;
