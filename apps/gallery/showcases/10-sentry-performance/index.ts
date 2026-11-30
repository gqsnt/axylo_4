// Placeholder for the Sentry recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '10',
  title: 'Sentry — Issues & Transaction Latency',
  lede: 'A full-bleed recreation inspired by Sentry.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Issues & Transaction Latency',
    render(ctx) {
      ctx.root.classList.add('sc-10');
      ctx.root.append(el('h1', '', 'Sentry — Issues & Transaction Latency'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
