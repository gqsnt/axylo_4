// Placeholder for the Vercel recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '08',
  title: 'Vercel — Edge Traffic & Web Vitals',
  lede: 'A full-bleed recreation inspired by Vercel.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Edge Traffic & Web Vitals',
    render(ctx) {
      ctx.root.classList.add('sc-08');
      ctx.root.append(el('h1', '', 'Vercel — Edge Traffic & Web Vitals'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
