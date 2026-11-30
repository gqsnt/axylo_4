// Placeholder for the FRED recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '14',
  title: 'FRED — Macro Inflation & Recessions',
  lede: 'A full-bleed recreation inspired by FRED.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Macro Inflation & Recessions',
    render(ctx) {
      ctx.root.classList.add('sc-14');
      ctx.root.append(el('h1', '', 'FRED — Macro Inflation & Recessions'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
