// Placeholder for the NASA / IPCC recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '15',
  title: 'NASA / IPCC — Global Temperature & CO2',
  lede: 'A full-bleed recreation inspired by NASA / IPCC.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Global Temperature & CO2',
    render(ctx) {
      ctx.root.classList.add('sc-15');
      ctx.root.append(el('h1', '', 'NASA / IPCC — Global Temperature & CO2'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
