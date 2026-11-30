// Placeholder for the Stripe recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '03',
  title: 'Stripe — Revenue & Payments Dashboard',
  lede: 'A full-bleed recreation inspired by Stripe.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Revenue & Payments Dashboard',
    render(ctx) {
      ctx.root.classList.add('sc-03');
      ctx.root.append(el('h1', '', 'Stripe — Revenue & Payments Dashboard'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
