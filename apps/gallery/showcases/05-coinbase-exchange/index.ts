// Placeholder for the Coinbase recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '05',
  title: 'Coinbase — Crypto Market & Portfolio',
  lede: 'A full-bleed recreation inspired by Coinbase.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Crypto Market & Portfolio',
    render(ctx) {
      ctx.root.classList.add('sc-05');
      ctx.root.append(el('h1', '', 'Coinbase — Crypto Market & Portfolio'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
