// Placeholder for the Formula 1 recreation; a showcase builder replaces it. `stub: true` makes the shell show the
// planned-page notice and keeps the inventory chart-call check off until real charts land.
import './style.css';
import { el, type ShowcaseDefinition } from '../../shell/kit.ts';

const showcase: ShowcaseDefinition = {
  id: '28',
  title: 'Formula 1 — Lap Telemetry & Sector Deltas',
  lede: 'A full-bleed recreation inspired by Formula 1.',
  stub: true,
  pages: [{
    id: 'overview',
    title: 'Overview',
    summary: 'Lap Telemetry & Sector Deltas',
    render(ctx) {
      ctx.root.classList.add('sc-28');
      ctx.root.append(el('h1', '', 'Formula 1 — Lap Telemetry & Sector Deltas'), el('p', '', 'Recreation in progress.'));
      return () => {};
    },
  }],
};
export default showcase;
