// Research Funding (public sector). Three pages with drill and full keyboard access: the funding portfolio
// (sunburst drills into a field, the bar follows), programme structure (tree of the drilled field), and the
// collaboration network (graph + chord). Drill state lives in the shared `field` filter, so it survives
// page switches, deep links and the back button.
import { bar, chord, graph, sunburst, tooltip, tree, type ShellChartBase } from 'axylo';
import { createSyncGroup } from 'axylo/sync';
import { actionButton, disposer, el, filterBar, filterRow, fmt, grid, kpiStrip, panel, remountOnFilter, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { hierarchy, matrix, network, slug, type HierarchyNode } from '../../data/datasets.ts';

type Chart = ShellChartBase<never, unknown>;
const cast = (c: unknown): Chart => c as Chart;
const pointField = (detail: unknown, key: string): string | null => {
  const p = detail && typeof detail === 'object' ? (detail as { point?: unknown }).point : undefined;
  const v = p && typeof p === 'object' ? (p as Record<string, unknown>)[key] : undefined;
  return typeof v === 'string' ? v : null;
};

// Values are $M awarded in the current funding round.
const FUNDING = hierarchy('National research fund', [
  ['Health sciences', ['Oncology', 'Neuroscience', 'Infectious disease', 'Public health']],
  ['Engineering', ['Materials', 'Robotics', 'Energy systems']],
  ['Natural sciences', ['Climate', 'Physics', 'Ecology', 'Chemistry']],
  ['Humanities', ['History', 'Languages']],
], 1212);
const FIELDS = FUNDING.children ?? [];
const fieldChoices = FIELDS.map(f => ({ value: f.id, label: f.label }));
const sum = (n: HierarchyNode): number => n.value ?? (n.children ?? []).reduce((s, c) => s + sum(c), 0);
const pickField = (ctx: PageContext): HierarchyNode | undefined => FIELDS.find(f => f.id === ctx.filter.field);
const filters = (ctx: PageContext) => filterRow(filterBar(ctx, 'field', 'Field', fieldChoices));

/** A keyboard hint plus a button that moves focus into the chart, so the tour starts without a mouse. */
function keyboardHint(c: Chart, p: { actions: HTMLElement }, name: string): void {
  p.actions.append(actionButton(`Focus ${name}`, () => c.focus(0)));
}

function portfolioPage(ctx: PageContext): () => void {
  const d = disposer();
  const field = pickField(ctx);
  const ring = panel('Awards by field and discipline', 'Select a field ring to drill in; select the centre or press All to go back up', 'tall');
  const ranking = panel(field ? `${field.label} disciplines` : 'Fields by award total', '$M awarded this round · arrow keys move, Enter selects');
  const s = sunburst(ring.host, { label: 'Research awards ($M)', data: field ? { ...FUNDING, children: [field] } : FUNDING }, { features: [tooltip()] });
  const rows = field ? field.children ?? [] : FIELDS;
  const b = bar(ranking.host, { label: field ? `${field.label} awards ($M)` : 'Awards by field ($M)', categories: rows.map(r => r.label), series: [{ name: 'Awarded ($M)', values: rows.map(sum) }] }, { features: [tooltip()] });
  d.add(s); d.add(b);
  const sync = createSyncGroup();
  sync.add(cast(s)); sync.add(cast(b));
  d.add(() => sync.destroy());
  s.on('select', det => {
    const id = pointField(det, 'id');
    if (id === 'root') ctx.setFilter('field', null);
    else if (id && FIELDS.some(f => f.id === id)) ctx.setFilter('field', id === field?.id ? null : id);
    else ring.status.textContent = det ? `Selected ${s.readout()?.text ?? ''}` : '';
  });
  b.on('select', det => {
    const label = pointField(det, 'category');
    const hit = FIELDS.find(f => f.label === label);
    if (hit) ctx.setFilter('field', hit.id);
    else ranking.status.textContent = det ? b.readout()?.text ?? '' : '';
  });
  keyboardHint(cast(s), ring, 'sunburst');
  keyboardHint(cast(b), ranking, 'bars');
  const total = sum(FUNDING);
  const kpis = kpiStrip([
    { label: 'Total awarded', value: fmt.money.format(total * 1e6) },
    { label: field ? field.label : 'Fields', value: field ? fmt.pct.format(sum(field) / total) : String(FIELDS.length), delta: field ? 'of the fund' : undefined },
    { label: 'Disciplines', value: String(rows.length) },
  ]);
  ctx.root.append(filters(ctx), kpis.root, grid(2, ring.root, ranking.root));
  return d.run;
}

function programmesPage(ctx: PageContext): () => void {
  const d = disposer();
  const field = pickField(ctx) ?? FIELDS[0]!;
  // Each discipline splits into three programme lines with fixed shares, so the tree adds up to its bar.
  const programmes: HierarchyNode = {
    id: field.id, label: field.label,
    children: (field.children ?? []).map(c => ({ id: c.id, label: c.label, children: [
      { id: `${c.id}-fellowships`, label: 'Fellowships', value: Math.round((c.value ?? 0) * 0.3) },
      { id: `${c.id}-projects`, label: 'Project grants', value: Math.round((c.value ?? 0) * 0.5) },
      { id: `${c.id}-infra`, label: 'Infrastructure', value: (c.value ?? 0) - Math.round((c.value ?? 0) * 0.3) - Math.round((c.value ?? 0) * 0.5) },
    ] })),
  };
  const structure = panel(`${field.label} programme structure`, 'Tab into the tree; arrows walk parent / child / sibling, Enter selects', 'tall');
  const lines = panel('Programme lines', '$M across the field\'s disciplines');
  const t = tree(structure.host, { label: `${field.label} programmes`, data: programmes }, { features: [tooltip()] });
  const kinds = ['Fellowships', 'Project grants', 'Infrastructure'];
  const totals = kinds.map(k => (programmes.children ?? []).reduce((s, c) => s + ((c.children ?? []).find(g => g.label === k)?.value ?? 0), 0));
  const b = bar(lines.host, { label: 'Programme lines ($M)', categories: kinds, series: [{ name: field.label, values: totals }] }, { features: [tooltip()] });
  d.add(t); d.add(b);
  const sync = createSyncGroup();
  sync.add(cast(t)); sync.add(cast(b));
  d.add(() => sync.destroy());
  t.on('select', det => { structure.status.textContent = det ? `Node: ${pointField(det, 'path') ?? ''} · ${t.readout()?.text ?? ''}` : ''; });
  b.on('select', det => { lines.status.textContent = det ? b.readout()?.text ?? '' : ''; });
  keyboardHint(cast(t), structure, 'tree');
  keyboardHint(cast(b), lines, 'bars');
  ctx.root.append(filters(ctx), grid(2, structure.root, lines.root), el('p', 'g-note', pickField(ctx) ? 'Showing the field drilled into on the portfolio page.' : 'No field selected: showing the first field. Pick one above.'));
  return d.run;
}

const INSTITUTES = ['Capital University', 'Coastal Institute', 'Northern Tech', 'Valley Medical School', 'National Lab', 'Arts Academy'];

function collaborationPage(ctx: PageContext): () => void {
  const d = disposer();
  const field = pickField(ctx);
  const seed = 1220 + (field ? FIELDS.indexOf(field) : 0);
  const net = panel('Co-investigator network', `Shared awards between institutions · ${field?.label ?? 'all fields'}`, 'tall');
  const flows = panel('Funding flow between institutions', 'Lead → partner $M · keyboard: arrows move between groups');
  const g = graph(net.host, { label: 'Co-investigator network', ...network(INSTITUTES, seed) }, { features: [tooltip()] });
  const c = chord(flows.host, { label: 'Lead to partner funding ($M)', labels: INSTITUTES, matrix: matrix(INSTITUTES.length, seed) }, { features: [tooltip()] });
  d.add(g); d.add(c);
  const sync = createSyncGroup();
  sync.add(cast(g)); sync.add(cast(c));
  d.add(() => sync.destroy());
  const ids = INSTITUTES.map(slug);
  g.on('select', det => { const id = pointField(det, 'id'); const i = id ? ids.indexOf(id) : -1; net.status.textContent = i >= 0 ? `${INSTITUTES[i]} · ${g.readout()?.text ?? ''}` : ''; if (i >= 0) c.focus(i); });
  c.on('select', det => { flows.status.textContent = det ? c.readout()?.text ?? '' : ''; });
  keyboardHint(cast(g), net, 'network');
  keyboardHint(cast(c), flows, 'chord');
  ctx.root.append(filters(ctx), grid(2, net.root, flows.root));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '12',
  title: 'Research Funding',
  lede: 'Where a national research fund goes: by field, by programme and between institutions. Every chart is fully usable from the keyboard.',
  pages: [
    { id: 'portfolio', title: 'Portfolio', summary: 'Select a field in the sunburst (or its bar) to drill in; the drill follows you to the other pages.', render: ctx => remountOnFilter(ctx, portfolioPage) },
    { id: 'programmes', title: 'Programmes', summary: 'The drilled field as a tree of disciplines and programme lines, with the totals per line.', render: ctx => remountOnFilter(ctx, programmesPage) },
    { id: 'collaboration', title: 'Collaboration', summary: 'Selecting an institution in the network moves keyboard focus to its group in the chord.', render: ctx => remountOnFilter(ctx, collaborationPage) },
  ],
};
export default showcase;
