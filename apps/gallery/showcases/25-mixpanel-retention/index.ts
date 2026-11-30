// Placeholder for the Mixpanel recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '25',
  title: 'Mixpanel — Funnel & Cohort Retention',
  lede: 'A full-bleed recreation inspired by Mixpanel.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Funnel & Cohort Retention',
    render(ctx) {
      ctx.root.classList.add('sc-25');
      ctx.root.append(el('h1', '', 'Mixpanel — Funnel & Cohort Retention'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
