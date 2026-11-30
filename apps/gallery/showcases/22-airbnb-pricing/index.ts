// Placeholder for the Airbnb recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '22',
  title: 'Airbnb — Market Pricing & Occupancy',
  lede: 'A full-bleed recreation inspired by Airbnb.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Market Pricing & Occupancy',
    render(ctx) {
      ctx.root.classList.add('sc-22');
      ctx.root.append(el('h1', '', 'Airbnb — Market Pricing & Occupancy'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
