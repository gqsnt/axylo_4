// Placeholder for the TradingView recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '02',
  title: 'TradingView — Pro Market Terminal',
  lede: 'A full-bleed recreation inspired by TradingView.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Pro Market Terminal',
    render(ctx) {
      ctx.root.classList.add('sc-02');
      ctx.root.append(el('h1', '', 'TradingView — Pro Market Terminal'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
