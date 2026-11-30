// Placeholder for the Open City Budget recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '29',
  title: 'Open City Budget — SSR & Web Components',
  lede: 'A full-bleed recreation inspired by Open City Budget.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'SSR & Web Components',
    render(ctx) {
      ctx.root.classList.add('sc-29');
      ctx.root.append(el('h1', '', 'Open City Budget — SSR & Web Components'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
