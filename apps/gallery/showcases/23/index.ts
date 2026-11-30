// Sports Performance (sport). Two pages: squad profiles (parallel + radar + lollipop) and the season (calendar +
// dumbbell). A shared `unit` filter (attack / defence) narrows every chart on both pages; legends toggle series.
// Note: `@axylo/web-components` is not mapped by the gallery's tsconfig paths or build.mjs, so this showcase
// mounts the same drivers directly; the <axylo-chart> variant waits on that wiring (reported by the lane).
import { calendar, dumbbell, lollipop, parallel, radar, tooltip, type ShellChartBase } from 'axylo';
import { legend } from 'axylo/features/chrome';
import { createSyncGroup } from 'axylo/sync';
import { disposer, el, filterBar, filterRow, fmt, grid, kpiStrip, panel, remountOnFilter, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { dailyActivity, values } from '../../data/datasets.ts';

type Chart = ShellChartBase<never, unknown>;
const cast = (c: unknown): Chart => c as Chart;

const SQUAD = [
  { name: 'Okafor', unit: 'attack' }, { name: 'Lindqvist', unit: 'attack' }, { name: 'Moreau', unit: 'attack' },
  { name: 'Haddad', unit: 'defence' }, { name: 'Brennan', unit: 'defence' }, { name: 'Sato', unit: 'defence' },
] as const;
const unitChoices = [{ value: 'attack', label: 'Attack' }, { value: 'defence', label: 'Defence' }];
const SPRINT = values(6, 28, 36, 231);
const DISTANCE = values(6, 9, 13, 232);
const DUELS = values(6, 40, 75, 233);
const PASSING = values(6, 70, 93, 234);
const AXES = ['Speed', 'Endurance', 'Strength', 'Passing', 'Vision'];
const PROFILE = SQUAD.map((_, i) => values(5, 55, 98, 240 + i));

const squad = (ctx: PageContext) => SQUAD.map((p, i) => ({ ...p, i })).filter(p => !ctx.filter.unit || p.unit === ctx.filter.unit);

function profilesPage(ctx: PageContext): () => void {
  const d = disposer();
  const players = squad(ctx);
  const par = panel('Match metrics by player', 'Sprint km/h, distance km, duels won %, pass accuracy % · one line per player', 'tall');
  const rad = panel('Athletic profile', 'Scouting scores 0–100 · toggle players in the legend');
  const lol = panel('Pass accuracy', 'Season average % per player');
  const kpis = kpiStrip([
    { label: 'Players', value: String(players.length) },
    { label: 'Top sprint', value: `${Math.max(...players.map(p => SPRINT[p.i]!))} km/h`, trend: 'up', delta: 'Season best' },
    { label: 'Avg distance', value: `${fmt.num.format(players.reduce((s, p) => s + DISTANCE[p.i]!, 0) / players.length)} km` },
  ]);
  const sync = createSyncGroup();
  d.add(() => sync.destroy());
  const charts = [
    cast(parallel(par.host, {
      label: 'Match metrics by player', names: players.map(p => p.name),
      dimensions: [
        { label: 'Sprint (km/h)', values: players.map(p => SPRINT[p.i]!) },
        { label: 'Distance (km)', values: players.map(p => DISTANCE[p.i]!) },
        { label: 'Duels won (%)', values: players.map(p => DUELS[p.i]!) },
        { label: 'Pass accuracy (%)', values: players.map(p => PASSING[p.i]!) },
      ],
    }, { features: [tooltip()] })),
    cast(radar(rad.host, { label: 'Athletic profile', axes: AXES, series: players.map(p => ({ name: p.name, values: PROFILE[p.i]! })) }, { features: [tooltip(), legend()] })),
    cast(lollipop(lol.host, { label: 'Pass accuracy (%)', categories: players.map(p => p.name), values: players.map(p => PASSING[p.i]!) }, { features: [tooltip()] })),
  ];
  for (const c of charts) { d.add(c); sync.add(c); }
  charts[1]!.on('focus', () => { rad.status.textContent = charts[1]!.readout()?.text ?? ''; });
  ctx.root.append(filterRow(filterBar(ctx, 'unit', 'Unit', unitChoices)), kpis.root, grid(1, par.root), grid(2, rad.root, lol.root));
  return d.run;
}

function seasonPage(ctx: PageContext): () => void {
  const d = disposer();
  const players = squad(ctx);
  const cal = panel('Training load calendar', 'Daily session load (AU) · June–August 2026', 'tall');
  const dum = panel('Pre-season vs mid-season fitness', 'Yo-Yo test level, start → end of block');
  const loadBase = ctx.filter.unit === 'attack' ? 46 : ctx.filter.unit === 'defence' ? 38 : 42;
  const entries = dailyActivity(92, loadBase, 250);
  const pre = values(6, 15, 18, 251), mid = values(6, 18, 22, 252);
  const sync = createSyncGroup();
  d.add(() => sync.destroy());
  const a = cast(calendar(cal.host, { label: 'Training load (AU)', entries }, { features: [tooltip()] }));
  const b = cast(dumbbell(dum.host, { label: 'Yo-Yo level, pre → mid season', categories: players.map(p => p.name), start: players.map(p => pre[p.i]!), end: players.map(p => mid[p.i]!) }, { features: [tooltip()] }));
  for (const c of [a, b]) { d.add(c); sync.add(c); }
  const total = entries.reduce((s, e) => s + e.value, 0);
  cal.status.textContent = `${fmt.int.format(total)} AU over ${entries.length} days`;
  ctx.root.append(filterRow(filterBar(ctx, 'unit', 'Unit', unitChoices)), grid(1, cal.root), grid(1, dum.root), el('p', 'g-note', 'The unit filter changes the squad and the unit-level load profile.'));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '23',
  title: 'Sports Performance',
  lede: 'A football squad’s match metrics, athletic profiles and training load, filtered by unit.',
  pages: [
    { id: 'profiles', title: 'Player profiles', summary: 'Parallel metrics, radar profiles and pass accuracy for the same players; toggle players in the radar legend.', render: ctx => remountOnFilter(ctx, profilesPage) },
    { id: 'season', title: 'Season load', summary: 'Daily training load beside each player’s fitness change across the block.', render: ctx => remountOnFilter(ctx, seasonPage) },
  ],
};
export default showcase;
