// Placeholder for the Financial Times recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '12',
  title: 'Financial Times — Editorial Data Story',
  lede: 'A full-bleed recreation inspired by Financial Times.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Editorial Data Story',
    render(ctx) {
      ctx.root.classList.add('sc-12');
      ctx.root.append(el('h1', '', 'Financial Times — Editorial Data Story'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
