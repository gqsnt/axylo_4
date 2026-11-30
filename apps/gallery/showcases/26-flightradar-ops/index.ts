// Placeholder for the Flightradar24 recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '26',
  title: 'Flightradar24 — Air Traffic Operations',
  lede: 'A full-bleed recreation inspired by Flightradar24.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Air Traffic Operations',
    render(ctx) {
      ctx.root.classList.add('sc-26');
      ctx.root.append(el('h1', '', 'Flightradar24 — Air Traffic Operations'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
