// Placeholder for the RTE éCO2mix recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '01',
  title: 'RTE éCO2mix — France Electricity Grid',
  lede: 'A full-bleed recreation inspired by RTE éCO2mix.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'France Electricity Grid',
    render(ctx) {
      ctx.root.classList.add('sc-01');
      ctx.root.append(el('h1', '', 'RTE éCO2mix — France Electricity Grid'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
