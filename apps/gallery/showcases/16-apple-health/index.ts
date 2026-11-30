// Placeholder for the Apple Health / Strava recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '16',
  title: 'Apple Health / Strava — Activity & Zones',
  lede: 'A full-bleed recreation inspired by Apple Health / Strava.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Activity & Zones',
    render(ctx) {
      ctx.root.classList.add('sc-16');
      ctx.root.append(el('h1', '', 'Apple Health / Strava — Activity & Zones'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
