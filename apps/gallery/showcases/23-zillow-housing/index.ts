// Placeholder for the Zillow recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '23',
  title: 'Zillow — Home Value & Metro Trends',
  lede: 'A full-bleed recreation inspired by Zillow.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Home Value & Metro Trends',
    render(ctx) {
      ctx.root.classList.add('sc-23');
      ctx.root.append(el('h1', '', 'Zillow — Home Value & Metro Trends'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
