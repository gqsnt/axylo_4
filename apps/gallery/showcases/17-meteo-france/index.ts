// Placeholder for the Météo-France recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '17',
  title: 'Météo-France — Forecast & Precipitation',
  lede: 'A full-bleed recreation inspired by Météo-France.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Forecast & Precipitation',
    render(ctx) {
      ctx.root.classList.add('sc-17');
      ctx.root.append(el('h1', '', 'Météo-France — Forecast & Precipitation'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
