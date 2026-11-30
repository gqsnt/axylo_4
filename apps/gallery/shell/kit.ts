// The showcase kit: the only shell module a showcase imports. Every helper is optional: a showcase owns its whole
// full-bleed page (layout, palette, type) and may compose bespoke DOM without any of the .g-* boxes below. Every element is built with createElement and
// classes from style.css; nothing here writes style properties, markup strings or inline styles, because the
// gallery runs under `style-src 'self'` without 'unsafe-inline'.

/** Page-level filter state, carried in the URL so it survives page switches and deep links. */
export type FilterState = Readonly<Record<string, string>>;

export interface PageContext {
  /** The page's own container; emptied by the shell after the disposer runs. */
  readonly root: HTMLElement;
  readonly filter: FilterState;
  /** Sets one shared filter key (or clears it with null); the shell updates the URL and notifies listeners. */
  setFilter(key: string, value: string | null): void;
  /** Called after every filter change while the page is mounted; returns an unsubscribe. */
  onFilter(listener: (filter: FilterState) => void): () => void;
}

export interface ShowcasePage {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  /** Mounts the page and returns its disposer (destroys charts, sync groups and listeners). */
  render(ctx: PageContext): () => void;
}

export interface ShowcaseDefinition {
  readonly id: string;
  readonly title: string;
  readonly lede: string;
  /** True while the folder holds a placeholder; the shell shows a planned-page notice instead of mounting it. */
  readonly stub?: boolean;
  readonly pages: readonly ShowcasePage[];
}

type Child = Node | string | null | undefined | false;

/** `el('div', 'g-card', child, …)`: class names only, text children become text nodes. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const c of children) if (c) node.append(c);
  return node;
}

export interface Panel {
  readonly root: HTMLElement;
  /** The chart host; sized by `.g-chart` (and `--tall` / `--short` modifiers) in style.css. */
  readonly host: HTMLElement;
  /** Right-aligned slot in the card header for actions such as the export bar. */
  readonly actions: HTMLElement;
  /** Footer line for a live reading of the coordinated state ("Selected: …"). */
  readonly status: HTMLElement;
}

let panelSeq = 0;

export function panel(title: string, subtitle = '', size: 'short' | 'default' | 'tall' = 'default'): Panel {
  const id = `g-panel-${++panelSeq}`;
  const heading = el('h3', 'g-card-title', title);
  heading.id = id;
  const actions = el('div', 'g-card-actions');
  const host = el('div', size === 'default' ? 'g-chart' : `g-chart g-chart--${size}`);
  const status = el('p', 'g-card-status');
  status.setAttribute('aria-live', 'polite');
  const root = el('section', 'g-card', el('header', 'g-card-head', el('div', 'g-card-titles', heading, subtitle ? el('p', 'g-card-sub', subtitle) : null), actions), host, status);
  root.setAttribute('aria-labelledby', id);
  return { root, host, actions, status };
}

/** A responsive grid; `cols` is a layout hint mapped to a class (1–4). */
export function grid(cols: 1 | 2 | 3 | 4, ...items: Child[]): HTMLElement {
  return el('div', `g-grid g-grid--${cols}`, ...items);
}

export interface Kpi { readonly label: string; readonly value: string; readonly delta?: string; readonly trend?: 'up' | 'down' | 'flat' }

/** A strip of headline numbers; returns a setter so pages can refresh values on filter changes. */
export function kpiStrip(items: readonly Kpi[]): { readonly root: HTMLElement; set(items: readonly Kpi[]): void } {
  const root = el('dl', 'g-kpis');
  const set = (next: readonly Kpi[]) => {
    root.replaceChildren(...next.map(k => el('div', 'g-kpi', el('dt', 'g-kpi-label', k.label), el('dd', 'g-kpi-value', k.value), k.delta ? el('dd', `g-kpi-delta g-kpi-delta--${k.trend ?? 'flat'}`, k.delta) : null)));
  };
  set(items);
  return { root, set };
}

export interface FilterChoice { readonly value: string; readonly label: string }

/** A labelled segmented control bound to one shared filter key; "All" clears it, so every filter is reversible. */
export function filterBar(ctx: PageContext, key: string, label: string, choices: readonly FilterChoice[]): HTMLElement {
  const group = el('div', 'g-seg');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  const all: FilterChoice = { value: '', label: 'All' };
  const buttons = [all, ...choices].map(choice => {
    const b = el('button', 'g-seg-btn', choice.label);
    b.type = 'button';
    b.dataset.value = choice.value;
    b.addEventListener('click', () => ctx.setFilter(key, choice.value || null));
    return b;
  });
  const sync = (f: FilterState) => { for (const b of buttons) b.setAttribute('aria-pressed', String((f[key] ?? '') === b.dataset.value)); };
  sync(ctx.filter);
  ctx.onFilter(sync);
  group.append(...buttons);
  return el('div', 'g-filter', el('span', 'g-filter-label', label), group);
}

/** The bar that holds a page's shared filters, above its charts. */
export function filterRow(...items: Child[]): HTMLElement {
  const row = el('div', 'g-filters', ...items);
  row.setAttribute('role', 'toolbar');
  row.setAttribute('aria-label', 'Page filters');
  return row;
}

/** Small action buttons (export, reset, pause) for a card header. */
export function actionButton(label: string, onClick: () => void, pressed?: boolean): HTMLButtonElement {
  const b = el('button', 'g-btn', label);
  b.type = 'button';
  if (pressed !== undefined) b.setAttribute('aria-pressed', String(pressed));
  b.addEventListener('click', onClick);
  return b;
}

/** Saves a Blob through a temporary object URL (img-src/blob: is allowed; nothing is navigated). */
export function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = el('a', 'g-hidden');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export interface Exporters {
  readonly svg: () => Blob;
  readonly csv: () => string;
  readonly png: () => Promise<Blob>;
}

/** SVG / CSV / PNG buttons; the exporters come from `axylo/export` in the showcase so the shell never loads it. */
export function exportBar(name: string, exporters: Exporters): HTMLElement {
  const bar = el('div', 'g-export',
    actionButton('SVG', () => download(exporters.svg(), `${name}.svg`)),
    actionButton('CSV', () => download(new Blob([exporters.csv()], { type: 'text/csv' }), `${name}.csv`)),
    actionButton('PNG', () => { void exporters.png().then(b => download(b, `${name}.png`)); }));
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', `Export ${name}`);
  return bar;
}

/** Collects disposers so a page returns one. */
export function disposer(): { add(fn: (() => void) | { destroy(): void }): void; run(): void } {
  const fns: (() => void)[] = [];
  return {
    add: fn => { fns.push(typeof fn === 'function' ? fn : () => fn.destroy()); },
    run: () => { for (const fn of fns.splice(0).reverse()) { try { fn(); } catch { /* keep tearing down */ } } },
  };
}

/** Formats with fixed locale so readings and screenshots are deterministic. */
export const fmt = {
  num: new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }),
  int: new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }),
  pct: new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 }),
  money: new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 }),
};

/**
 * Re-renders a page whenever the shared filter changes, for pages whose charts are cheapest to rebuild. Filter
 * listeners registered inside are scoped to one render, and keyboard focus returns to the rebuilt filter button or plot.
 */
export function remountOnFilter(ctx: PageContext, render: (ctx: PageContext) => () => void): () => void {
  let inner: (() => void) | null = null;
  let scoped = new Set<(f: FilterState) => void>();
  const child: PageContext = {
    root: ctx.root,
    get filter() { return ctx.filter; },
    setFilter: (k, v) => ctx.setFilter(k, v),
    onFilter: l => { scoped.add(l); return () => scoped.delete(l); },
  };
  const mountInner = () => {
    const active = document.activeElement;
    const refocus = active instanceof HTMLElement && ctx.root.contains(active) && active.dataset.value !== undefined ? active.dataset.value : null;
    const chartHost = active?.matches('svg[tabindex="0"]') ? active.closest('.g-chart') : null;
    const chartIndex = chartHost ? Array.from(ctx.root.querySelectorAll('.g-chart')).indexOf(chartHost) : -1;
    inner?.();
    scoped = new Set();
    ctx.root.replaceChildren();
    inner = render(child);
    if (refocus !== null) ctx.root.querySelector<HTMLElement>(`.g-filters [data-value="${CSS.escape(refocus)}"]`)?.focus();
    if (chartIndex >= 0) {
      const replacement = ctx.root.querySelectorAll('.g-chart')[chartIndex];
      // The chart shell inserts its first frame in a microtask. Leave focus alone if another control took it.
      queueMicrotask(() => {
        if (replacement?.isConnected && document.activeElement === document.body) {
          replacement.querySelector<SVGSVGElement>('svg[tabindex="0"]')?.focus({ preventScroll: true });
        }
      });
    }
  };
  mountInner();
  const off = ctx.onFilter(() => mountInner());
  return () => { off(); inner?.(); inner = null; };
}

/** The hero-split layout: a wide primary chart with a narrower breakdown beside it (stacks on small screens). */
export function split(primary: Child, side: Child): HTMLElement {
  return el('div', 'g-split', primary, side);
}

/** A plain section heading inside a page. */
export function sectionTitle(text: string): HTMLElement {
  return el('h3', 'g-section-title', text);
}

/** A "Show table" toggle for a chart's accessible data table. */
export function tableToggle(chart: { openTable(): void; closeTable(): void }): HTMLButtonElement {
  let open = false;
  const b = actionButton('Show table', () => {
    open = !open;
    if (open) chart.openTable(); else chart.closeTable();
    b.textContent = open ? 'Hide table' : 'Show table';
    b.setAttribute('aria-pressed', String(open));
  }, false);
  return b;
}

/** Month labels for x = 1..12, fixed English so screenshots are deterministic. */
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
export const monthLabel = (v: number): string => MONTHS[(Math.round(v) - 1 + 120) % 12] ?? '';

/** Single-format export buttons for bespoke toolbars (the exporters come from `axylo/export` in the showcase). */
export const svgButton = (name: string, svg: () => Blob, className = 'g-btn'): HTMLButtonElement => {
  const b = actionButton('SVG', () => download(svg(), `${name}.svg`)); b.className = className; return b;
};
export const csvButton = (name: string, csv: () => string, className = 'g-btn'): HTMLButtonElement => {
  const b = actionButton('CSV', () => download(new Blob([csv()], { type: 'text/csv' }), `${name}.csv`)); b.className = className; return b;
};
export const pngButton = (name: string, png: () => Promise<Blob>, className = 'g-btn'): HTMLButtonElement => {
  const b = actionButton('PNG', () => { void png().then(blob => download(blob, `${name}.png`)); }); b.className = className; return b;
};

/** A tiny shared-focus channel so bespoke readouts (KPI tiles, legends) can follow a hovered x across charts. */
export function focusChannel<T>(): { set(value: T | null): void; on(listener: (value: T | null) => void): () => void } {
  const listeners = new Set<(value: T | null) => void>();
  return {
    set(value) { for (const l of [...listeners]) l(value); },
    on(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
}
