// Placeholder for the Spotify recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '18',
  title: 'Spotify — Listening Stats & Audio DNA',
  lede: 'A full-bleed recreation inspired by Spotify.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Listening Stats & Audio DNA',
    render(ctx) {
      ctx.root.classList.add('sc-18');
      ctx.root.append(el('h1', '', 'Spotify — Listening Stats & Audio DNA'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
