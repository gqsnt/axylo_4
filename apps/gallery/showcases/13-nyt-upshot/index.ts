// Placeholder for the NYT Upshot recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '13',
  title: 'NYT Upshot — Polling & Election Model',
  lede: 'A full-bleed recreation inspired by NYT Upshot.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Polling & Election Model',
    render(ctx) {
      ctx.root.classList.add('sc-13');
      ctx.root.append(el('h1', '', 'NYT Upshot — Polling & Election Model'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
