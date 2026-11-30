// Placeholder for the GitHub recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '06',
  title: 'GitHub — Contributions & Repo Insights',
  lede: 'A full-bleed recreation inspired by GitHub.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Contributions & Repo Insights',
    render(ctx) {
      ctx.root.classList.add('sc-06');
      ctx.root.append(el('h1', '', 'GitHub — Contributions & Repo Insights'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
