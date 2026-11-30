// Placeholder for the Shopify recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '21',
  title: 'Shopify — Live Store & Checkout Funnel',
  lede: 'A full-bleed recreation inspired by Shopify.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Live Store & Checkout Funnel',
    render(ctx) {
      ctx.root.classList.add('sc-21');
      ctx.root.append(el('h1', '', 'Shopify — Live Store & Checkout Funnel'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
