// Placeholder for the Our World in Data recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '11',
  title: 'Our World in Data — Interactive Research',
  lede: 'A full-bleed recreation inspired by Our World in Data.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Interactive Research',
    render(ctx) {
      ctx.root.classList.add('sc-11');
      ctx.root.append(el('h1', '', 'Our World in Data — Interactive Research'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
