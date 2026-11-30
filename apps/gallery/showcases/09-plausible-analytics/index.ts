// Placeholder for the Plausible recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '09',
  title: 'Plausible — Live Web Analytics',
  lede: 'A full-bleed recreation inspired by Plausible.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Live Web Analytics',
    render(ctx) {
      ctx.root.classList.add('sc-09');
      ctx.root.append(el('h1', '', 'Plausible — Live Web Analytics'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
