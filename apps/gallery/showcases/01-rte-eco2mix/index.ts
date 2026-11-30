// RTE éCO2mix recreation: the French grid operator's live production-mix page. Day/Week rebuilds every chart from
// deterministic synthetic data so the page is reproducible offline.
import './style.css';
import { area, bar, donut, line } from 'axylo';
import { disposer, el, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';

type Span = 'day' | 'week';
const SOURCES = ['Nucléaire', 'Éolien', 'Solaire', 'Hydraulique', 'Gaz', 'Bioénergies'] as const;

function series(span: Span) {
  const n = span === 'day' ? 96 : 7 * 24;
  const step = span === 'day' ? 0.25 : 1;
  const x = Float64Array.from({ length: n }, (_, i) => i * step);
  const hour = (i: number) => (i * step) % 24;
  const sun = (i: number) => Math.max(0, Math.sin(((hour(i) - 6) / 14) * Math.PI));
  const col = (f: (i: number) => number) => Float64Array.from({ length: n }, (_, i) => Math.round(f(i)));
  const mix = [
    col(i => 41000 + 1200 * Math.sin(i / 40)),
    col(i => 6200 + 2400 * Math.sin(i / 23 + 1)),
    col(i => 11800 * sun(i)),
    col(i => 7200 + 2600 * Math.sin(((hour(i) - 13) / 24) * 2 * Math.PI)),
    col(i => 2100 + 1500 * Math.max(0, Math.sin(((hour(i) - 12) / 24) * 2 * Math.PI))),
    col(() => 1150),
  ];
  const conso = col(i => 52000 + 7800 * Math.sin(((hour(i) - 9) / 24) * 2 * Math.PI) + 2600 * Math.sin(((hour(i) - 18) / 12) * 2 * Math.PI));
  const forecast = col(i => 52400 + 7500 * Math.sin(((hour(i) - 9.2) / 24) * 2 * Math.PI) + 2400 * Math.sin(((hour(i) - 18) / 12) * 2 * Math.PI));
  return { x, mix, conso, forecast };
}

function overview(ctx: PageContext): () => void {
  ctx.root.classList.add('sc-01');
  let span: Span = 'day';
  let charts = disposer();
  const prodHost = el('div', 'sc-01-chart sc-01-chart--tall');
  const consoHost = el('div', 'sc-01-chart');
  const co2Host = el('div', 'sc-01-chart');
  const mixHost = el('div', 'sc-01-chart');
  const totals = el('p', 'sc-01-total');
  totals.setAttribute('aria-live', 'polite');
  const tabs = (['day', 'week'] as const).map(s => {
    const b = el('button', 'sc-01-tab', s === 'day' ? 'Journée' : 'Semaine');
    b.type = 'button';
    b.addEventListener('click', () => { span = s; draw(); });
    return b;
  });
  const draw = () => {
    charts.run();
    charts = disposer();
    for (const b of tabs) b.setAttribute('aria-pressed', String(b.textContent === (span === 'day' ? 'Journée' : 'Semaine')));
    const d = series(span);
    charts.add(area(prodHost, { label: 'Production par filière (MW)', stacked: true, data: { x: d.x, series: SOURCES.map((name, i) => ({ name, values: d.mix[i]! })) } }));
    charts.add(line(consoHost, { label: 'Consommation réalisée et prévision J-1 (MW)', data: { x: d.x, series: [{ name: 'Consommation', values: d.conso }, { name: 'Prévision J-1', values: d.forecast }] } }));
    const hours = span === 'day' ? ['00h', '03h', '06h', '09h', '12h', '15h', '18h', '21h'] : ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
    const co2 = hours.map((_, i) => Math.round(span === 'day' ? 24 + 9 * Math.sin(i / 1.3) : 28 + 6 * Math.cos(i)));
    charts.add(bar(co2Host, { label: 'Intensité carbone (g CO2/kWh)', categories: hours, series: [{ name: 'g CO2/kWh', values: co2 }] }));
    const sums = d.mix.map(c => c.reduce((a, b) => a + b, 0) / c.length);
    charts.add(donut(mixHost, { label: 'Part de chaque filière dans la production', data: SOURCES.map((label, i) => ({ label, value: Math.round(sums[i]!) })) }));
    const total = sums.reduce((a, b) => a + b, 0);
    totals.textContent = `Production moyenne : ${Math.round(total).toLocaleString('fr-FR')} MW · ${Math.round((sums[0]! / total) * 100)} % nucléaire`;
  };
  const card = (title: string, sub: string, host: HTMLElement, wide = false) =>
    el('section', wide ? 'sc-01-card sc-01-card--wide' : 'sc-01-card', el('h2', 'sc-01-h2', title), el('p', 'sc-01-sub', sub), host);
  const header = el('header', 'sc-01-bar',
    el('div', 'sc-01-brand', el('span', 'sc-01-logo', 'rte'), el('span', 'sc-01-app', 'éCO2mix')),
    el('nav', 'sc-01-nav', el('span', '', 'Consommation'), el('span', 'sc-01-nav-on', 'Production'), el('span', '', 'Émissions de CO2'), el('span', '', 'Échanges')));
  const tools = el('div', 'sc-01-tools', el('div', 'sc-01-tabs', ...tabs), totals);
  tools.setAttribute('role', 'toolbar');
  tools.setAttribute('aria-label', 'Période');
  ctx.root.append(header, el('main', 'sc-01-main',
    el('h1', 'sc-01-h1', 'Électricité en France — données en temps réel'),
    tools,
    el('div', 'sc-01-grid',
      card('Production par filière', 'Puissance en MW, empilée par source', prodHost, true),
      card('Consommation', 'Réalisée vs prévision de la veille', consoHost),
      card('Émissions de CO2', 'Intensité carbone de la production', co2Host),
      card('Mix de production', 'Part moyenne de chaque filière', mixHost))));
  draw();
  return () => charts.run();
}

const showcase: ShowcaseDefinition = {
  id: '01',
  title: 'RTE éCO2mix — France Electricity Grid',
  lede: 'France’s live electricity mix: production by source, consumption vs forecast and carbon intensity.',
  pages: [{ id: 'overview', title: 'Production', summary: 'Nuclear carries the base; solar lifts midday output.', render: overview }],
};
export default showcase;
