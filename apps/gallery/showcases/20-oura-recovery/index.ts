// Placeholder for the Oura / Whoop recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '20',
  title: 'Oura / Whoop — Sleep & HRV Recovery',
  lede: 'A full-bleed recreation inspired by Oura / Whoop.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Sleep & HRV Recovery',
    render(ctx) {
      ctx.root.classList.add('sc-20');
      ctx.root.append(el('h1', '', 'Oura / Whoop — Sleep & HRV Recovery'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
