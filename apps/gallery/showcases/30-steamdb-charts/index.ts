// Placeholder for the SteamDB recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '30',
  title: 'SteamDB — Concurrent Players & Sentiment',
  lede: 'A full-bleed recreation inspired by SteamDB.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Concurrent Players & Sentiment',
    render(ctx) {
      ctx.root.classList.add('sc-30');
      ctx.root.append(el('h1', '', 'SteamDB — Concurrent Players & Sentiment'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
