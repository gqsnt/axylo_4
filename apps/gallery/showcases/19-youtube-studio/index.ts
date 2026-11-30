// Placeholder for the YouTube Studio recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '19',
  title: 'YouTube Studio — Creator Analytics',
  lede: 'A full-bleed recreation inspired by YouTube Studio.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Creator Analytics',
    render(ctx) {
      ctx.root.classList.add('sc-19');
      ctx.root.append(el('h1', '', 'YouTube Studio — Creator Analytics'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
