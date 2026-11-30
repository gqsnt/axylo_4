// NYT Upshot style election model: white newsroom page, serif headline, red/blue polling palette, a candidate toggle
// and four charts. Poll figures are deterministic synthetic data.
import './style.css';
import { line } from 'axylo/charts/line';
import { area } from 'axylo/charts/area';
import { histogram } from 'axylo/charts/histogram';
import { scatter } from 'axylo/charts/scatter';
import { annotations, legend } from 'axylo/features/chrome';
import { tooltip } from 'axylo/features/tooltip';
import { normalSample } from '../../data/datasets.ts';
import { disposer, el, type ShowcaseDefinition } from '../../shell/kit.ts';

const RED = '#c93135', BLUE = '#2b6cb0';
const DAYS = Float64Array.from({ length: 120 }, (_, i) => i);
const dem = Float64Array.from(DAYS, i => Math.round((46.2 + 2.1 * Math.sin(i / 19) + i * 0.012) * 10) / 10);
const rep = Float64Array.from(DAYS, i => Math.round((45.8 - 1.6 * Math.sin(i / 23) + i * 0.006) * 10) / 10);
const winProb = Float64Array.from(DAYS, (_, i) => Math.round(Math.min(95, Math.max(5, 50 + (dem[i]! - rep[i]!) * 9)) * 10) / 10);
const dayLabel = (v: number) => { const d = new Date(Date.UTC(2024, 6, 1) + Math.round(v) * 86_400_000); return `${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()]} ${d.getUTCDate()}`; };
const POLLSTERS = ['Siena', 'Marist', 'Quinnipiac', 'Emerson', 'YouGov', 'Ipsos', 'Monmouth', 'SurveyUSA', 'Fox', 'CNN', 'Morning Consult', 'Rasmussen'];
const sampleSize = Float64Array.from(POLLSTERS, (_, i) => 600 + ((i * 397) % 1800));
const bias = Float64Array.from(POLLSTERS, (_, i) => Math.round((((i * 7) % 11) - 5) * 0.55 * 10) / 10);

const showcase: ShowcaseDefinition = {
  id: '13',
  title: 'NYT Upshot — Polling & Election Model',
  lede: 'A newsroom election model: polling average, win probability, simulated outcomes and pollster house effects.',
  pages: [{
    id: 'model',
    title: 'Election model',
    summary: 'Polling & Election Model',
    render(ctx) {
      const d = disposer();
      ctx.root.classList.add('sc-13');
      const pollHost = el('div', 'sc13-host sc13-host--tall');
      const probHost = el('div', 'sc13-host');
      const histHost = el('div', 'sc13-host');
      const biasHost = el('div', 'sc13-host');
      const poll = line(pollHost, {
        label: 'National polling average, two-way vote share',
        data: { x: DAYS, series: [{ name: 'Democrat', values: dem, color: BLUE }, { name: 'Republican', values: rep, color: RED }] },
        xFormat: dayLabel, yFormat: v => `${v.toFixed(1)}%`,
      }, { features: [tooltip(), legend(), annotations({ items: [
        { kind: 'line', axis: 'x', value: 52, label: 'First debate' },
        { kind: 'line', axis: 'x', value: 88, label: 'Convention' },
      ] })] });
      d.add(poll);
      const prob = area(probHost, {
        label: 'Chance of winning the Senate', data: { x: DAYS, series: [{ name: 'Democrats win', values: winProb, color: BLUE }, { name: 'Republicans win', values: Float64Array.from(winProb, p => Math.round((100 - p) * 10) / 10), color: RED }] },
        stacked: true, xAxis: { format: dayLabel }, yAxis: { format: (v: number) => `${Math.round(v)}%` },
      }, { features: [tooltip()] });
      d.add(prob);
      d.add(histogram(histHost, { label: 'Simulated Democratic Senate seats, 10,000 runs', values: normalSample(2000, 50, 2.6, 13), bins: 21, color: '#6b7a8f' }));
      d.add(scatter(biasHost, {
        label: 'Pollster house effect vs sample size', series: [{ name: 'Pollster', x: sampleSize, y: bias, color: '#555555', radius: 6 }],
        xAxis: { format: (v: number) => `${Math.round(v)}` }, yAxis: { format: (v: number) => (v > 0 ? `D+${v.toFixed(1)}` : v < 0 ? `R+${(-v).toFixed(1)}` : "Even") },
      }, { features: [tooltip()] }));

      const latest = DAYS.length - 1;
      const toggle = el('div', 'sc13-toggle');
      toggle.setAttribute('role', 'group');
      toggle.setAttribute('aria-label', 'Race');
      const raceNote = el('p', 'sc13-note', 'Showing: Senate control');
      for (const race of ['Senate', 'House', 'Presidency']) {
        const b = el('button', 'sc13-toggle-btn', race);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(race === 'Senate'));
        b.addEventListener('click', () => {
          for (const x of toggle.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
          raceNote.textContent = `Showing: ${race} control`;
          const shift = race === 'House' ? -6 : race === 'Presidency' ? 3 : 0;
          const p = Float64Array.from(winProb, v => Math.min(97, Math.max(3, v + shift)));
          prob.update({ label: `Chance of winning the ${race}`, data: { x: DAYS, series: [{ name: 'Democrats win', values: p, color: BLUE }, { name: 'Republicans win', values: Float64Array.from(p, v => 100 - v), color: RED }] }, stacked: true, xAxis: { format: dayLabel }, yAxis: { format: (v: number) => `${Math.round(v)}%` } });
        });
        toggle.append(b);
      }
      ctx.root.append(
        el('header', 'sc13-mast', el('span', 'sc13-paper', 'The New York Times'), el('span', 'sc13-section', 'The Upshot')),
        el('article', 'sc13-article',
          el('h1', 'sc13-headline', 'Who Will Win Control of the Senate? Our Forecast'),
          el('p', 'sc13-dek', 'Updated daily with the latest polls. The race remains close, and a normal polling error in either direction would change the outcome.'),
          el('div', 'sc13-topline',
            el('div', 'sc13-cand sc13-cand--dem', el('span', 'sc13-cand-name', 'Democrats'), el('span', 'sc13-cand-num', `${Math.round(winProb[latest]!)}%`)),
            el('div', 'sc13-cand sc13-cand--rep', el('span', 'sc13-cand-name', 'Republicans'), el('span', 'sc13-cand-num', `${Math.round(100 - winProb[latest]!)}%`))),
          el('section', 'sc13-block', el('h2', 'sc13-h2', 'The polling average'), el('p', 'sc13-note', 'Adjusted for pollster quality and house effects.'), pollHost),
          el('section', 'sc13-block', el('h2', 'sc13-h2', 'How the forecast has changed'), toggle, raceNote, probHost),
          el('div', 'sc13-pair',
            el('section', 'sc13-block', el('h2', 'sc13-h2', 'The range of outcomes'), el('p', 'sc13-note', 'Each bar counts simulations ending with that many seats.'), histHost),
            el('section', 'sc13-block', el('h2', 'sc13-h2', 'Which pollsters lean which way'), el('p', 'sc13-note', 'Average house effect relative to the polling average.'), biasHost)),
          el('p', 'sc13-method', 'Methodology: synthetic sample data for demonstration. Polls weighted by recency, sample size and pollster rating.'),
        ),
      );
      return () => d.run();
    },
  }],
};
export default showcase;
