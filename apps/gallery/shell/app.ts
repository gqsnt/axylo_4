// Gallery shell: sidebar of the 14 showcases grouped by customization tier, page tabs, page lifecycle and URL state. It imports no chart code;
// each showcase arrives as its own chunk through `loadShowcase`.
import { CATALOG, catalogEntry, loadShowcase, TIERS, type ShowcaseEntry } from '../manifest.ts';
import { el, type FilterState, type PageContext, type ShowcaseDefinition } from './kit.ts';
import { formatRoute, parseRoute, replaceFilter, type Route } from './router.ts';
import { mountThemeSwitch } from './theme.ts';

const main = document.getElementById('g-main')!;
const nav = document.getElementById('g-nav')!;
const menu = document.querySelector<HTMLButtonElement>('.g-menu')!;

let route: Route = parseRoute(location.hash);
let dispose: (() => void) | null = null;
let listeners = new Set<(f: FilterState) => void>();
let mounted = '';
let token = 0;

const tierLabel = (t: ShowcaseEntry['tier']): string => TIERS.find(x => x.id === t)!.label;
const badge = (t: ShowcaseEntry['tier']): HTMLElement => el('span', `g-badge g-badge--${t}`, tierLabel(t));

function renderNav(): void {
  const groups = TIERS.map(t => {
    const list = el('ol', 'g-nav-list');
    for (const s of CATALOG.filter(x => x.tier === t.id)) {
      const a = el('a', 'g-nav-link', el('span', 'g-nav-id', s.id), el('span', 'g-nav-title', s.title));
      a.href = formatRoute({ showcase: s.id, page: null, filter: {} });
      a.dataset.id = s.id;
      list.append(el('li', 'g-nav-item', a));
    }
    return el('section', 'g-nav-group', el('p', 'g-nav-head', badge(t.id)), list);
  });
  nav.replaceChildren(...groups);
}

function markNav(): void {
  for (const a of nav.querySelectorAll<HTMLAnchorElement>('.g-nav-link')) {
    if (a.dataset.id === route.showcase) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

function teardown(): void {
  if (dispose) { try { dispose(); } catch { /* the next page still mounts */ } }
  dispose = null;
  listeners = new Set();
  mounted = '';
}

function home(): void {
  teardown();
  const sections = TIERS.map(t => {
    const cards = CATALOG.filter(s => s.tier === t.id).map(s => {
      const a = el('a', 'g-tile', el('span', 'g-tile-id', s.id), el('span', 'g-tile-title', s.title), el('span', 'g-tile-meta', `${s.domain} · ${s.pages} ${s.pages === 1 ? 'page' : 'pages'}`), el('span', 'g-tile-charts', s.charts.join(' · ')));
      a.href = formatRoute({ showcase: s.id, page: null, filter: {} });
      return el('li', 'g-tile-item', a);
    });
    return el('section', 'g-tier', el('h2', 'g-h2 g-tier-head', badge(t.id), el('span', 'g-tier-blurb', t.blurb)), el('ol', 'g-tiles', ...cards));
  });
  main.replaceChildren(
    el('header', 'g-hero', el('h1', 'g-h1', 'Axylo showcase gallery'), el('p', 'g-lede', 'Fourteen realistic pages, from the plain two-argument call to fully branded apps. Each one shows the configuration it needed, so you can compare the effort tier by tier.')),
    ...sections);
  document.title = 'Axylo Showcase Gallery';
}

function placeholder(entry: ShowcaseEntry): void {
  teardown();
  main.replaceChildren(el('header', 'g-hero', el('p', 'g-eyebrow', `Showcase ${entry.id} · ${entry.domain}`), el('h1', 'g-h1', entry.title),
    el('p', 'g-lede', `Planned: ${entry.pages} ${entry.pages === 1 ? 'page' : 'pages'} with ${entry.charts.join(', ')}.`)),
    el('div', 'g-empty', el('p', '', 'This showcase has not been built yet.')));
  document.title = `${entry.title} · Axylo Gallery`;
}

function tabs(def: ShowcaseDefinition, active: string): HTMLElement {
  const list = el('div', 'g-tabs');
  list.setAttribute('role', 'navigation');
  list.setAttribute('aria-label', `${def.title} pages`);
  for (const p of def.pages) {
    const a = el('a', 'g-tab', p.title);
    // Pages share the filter, so switching keeps it in the URL.
    a.href = formatRoute({ showcase: def.id, page: p.id, filter: route.filter });
    if (p.id === active) a.setAttribute('aria-current', 'page');
    list.append(a);
  }
  return list;
}

async function show(): Promise<void> {
  const mine = ++token;
  markNav();
  if (!route.showcase) { home(); return; }
  const entry = catalogEntry(route.showcase);
  if (!entry) { home(); return; }
  const def = await loadShowcase(entry);
  if (mine !== token) return;
  if (!def) { placeholder(entry); return; }
  const page = def.pages.find(p => p.id === route.page) ?? def.pages[0]!;
  const key = `${def.id}/${page.id}`;
  if (key === mounted) return;
  teardown();
  const root = el('div', `g-page g-layout--${entry.layout}`);
  root.dataset.page = key;
  const dx = el('details', 'g-dx', el('summary', 'g-dx-sum', 'How it\u2019s configured (DX)'), el('pre', 'g-dx-code', el('code', '', entry.dx)));
  main.replaceChildren(
    el('header', 'g-hero g-hero--page', el('p', 'g-eyebrow', badge(entry.tier), ` Showcase ${def.id} · ${entry.domain}`), el('h1', 'g-h1', def.title), el('p', 'g-lede', def.lede)),
    dx,
    ...(def.pages.length > 1 ? [tabs(def, page.id)] : []),
    el('h2', 'g-h2', page.title), el('p', 'g-page-sum', page.summary),
    root);
  const ctx: PageContext = {
    root,
    get filter() { return route.filter; },
    setFilter(k, v) {
      route = replaceFilter(route, k, v);
      for (const a of main.querySelectorAll<HTMLAnchorElement>('.g-tab')) {
        const r = parseRoute(a.getAttribute('href') ?? '');
        a.href = formatRoute({ ...r, filter: route.filter });
      }
      for (const l of [...listeners]) l(route.filter);
    },
    onFilter(l) { listeners.add(l); return () => listeners.delete(l); },
  };
  mounted = key;
  document.title = `${page.title} · ${def.title} · Axylo Gallery`;
  try {
    dispose = page.render(ctx);
  } catch (error) {
    root.replaceChildren(el('div', 'g-empty', el('p', '', `This page failed to render: ${String(error)}`)));
  }
}

function onHash(): void {
  if (location.hash && !location.hash.startsWith('#/')) return;
  const next = parseRoute(location.hash);
  const pageChanged = next.showcase !== route.showcase || next.page !== route.page;
  route = next;
  if (pageChanged) { mounted = ''; closeMenu(); void show().then(() => main.focus({ preventScroll: false })); }
  else for (const l of [...listeners]) l(route.filter);
}

function closeMenu(): void { nav.classList.remove('g-nav--open'); menu.setAttribute('aria-expanded', 'false'); }

menu.addEventListener('click', () => {
  const open = !nav.classList.contains('g-nav--open');
  nav.classList.toggle('g-nav--open', open);
  menu.setAttribute('aria-expanded', String(open));
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && nav.classList.contains('g-nav--open')) { closeMenu(); menu.focus(); } });

// The skip link's fragment would be read as a route, so it moves focus itself.
document.querySelector('.g-skip')?.addEventListener('click', e => { e.preventDefault(); main.focus(); });

mountThemeSwitch(document.querySelector<HTMLElement>('.g-theme')!);
renderNav();
addEventListener('hashchange', onHash);
void show();
