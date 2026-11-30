// Placeholder for the World Bank recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '27',
  title: 'World Bank — Global Trade & GDP Flows',
  lede: 'A full-bleed recreation inspired by World Bank.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Global Trade & GDP Flows',
    render(ctx) {
      ctx.root.classList.add('sc-27');
      ctx.root.append(el('h1', '', 'World Bank — Global Trade & GDP Flows'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
