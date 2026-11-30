// Placeholder for the Grafana recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '07',
  title: 'Grafana — Golden Signals APM',
  lede: 'A full-bleed recreation inspired by Grafana.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Golden Signals APM',
    render(ctx) {
      ctx.root.classList.add('sc-07');
      ctx.root.append(el('h1', '', 'Grafana — Golden Signals APM'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
