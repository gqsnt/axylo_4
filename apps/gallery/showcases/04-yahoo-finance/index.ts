// Placeholder for the Yahoo Finance recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '04',
  title: 'Yahoo Finance — Equity Quote Page',
  lede: 'A full-bleed recreation inspired by Yahoo Finance.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Equity Quote Page',
    render(ctx) {
      ctx.root.classList.add('sc-04');
      ctx.root.append(el('h1', '', 'Yahoo Finance — Equity Quote Page'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
