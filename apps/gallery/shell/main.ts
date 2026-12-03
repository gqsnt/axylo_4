// Gallery shell: a 40px launcher bar (home, prev/next, searchable jump list, Inspect DX) above a full-bleed stage.
// It imports no chart code and forces no chrome, colour or font on a showcase: each one arrives as its own chunk
// through `loadShowcase` and owns the whole page below the bar.
import { CATALOG, catalogEntry, GROUPS, loadShowcase, type ShowcaseEntry } from '../catalog.ts';
import { el, type FilterState, type PageContext, type ShowcaseDefinition } from './kit.ts';
import { formatRoute, parseRoute, replaceFilter, type Route } from './router.ts';
import { mountThemeSwitch } from './theme.ts';

/** Showcase folder -> hashed route sheet, compiled in by build.mjs; folders without a style.css are absent. */
declare const __GALLERY_ROUTE_CSS__: Readonly<Record<string, string>>;

const main = document.getElementById('g-main')!;
const bar = document.getElementById('g-bar')!;

let route: Route = parseRoute(location.hash);
let dispose: (() => void) | null = null;
let listeners = new Set<(f: FilterState) => void>();
let mounted = '';
let token = 0;

const href = (id: string, page: string | null = null, filter: FilterState = {}) => formatRoute({ showcase: id, page, filter });
const groupLabel = (g: ShowcaseEntry['group']): string => GROUPS.find(x => x.id === g)!.label;
const current = (): ShowcaseEntry | undefined => (route.showcase && route.showcase !== 'home' ? catalogEntry(route.showcase) : undefined);

// --- launcher bar ---------------------------------------------------------------------------------------------------
const homeLink = el('a', 'g-home', 'Axylo · 30 Real-World Recreations + Chart Lab');
homeLink.href = '#/';
const prev = el('a', 'g-arrow', '‹'); prev.setAttribute('aria-label', 'Previous recreation');
const next = el('a', 'g-arrow', '›'); next.setAttribute('aria-label', 'Next recreation');
const jumpBtn = el('button', 'g-jump-btn', 'Jump to site');
jumpBtn.type = 'button';
jumpBtn.setAttribute('aria-expanded', 'false');
jumpBtn.setAttribute('aria-controls', 'g-jump');
const search = el('input', 'g-jump-search');
search.type = 'search';
search.placeholder = 'Search 31 showcases…';
search.setAttribute('aria-label', 'Search recreations');
const jumpList = el('ul', 'g-jump-list');
const jump = el('div', 'g-jump', search, jumpList);
jump.id = 'g-jump';
jump.hidden = true;
const tabs = el('nav', 'g-tabs');
tabs.setAttribute('aria-label', 'Pages');
const dxBtn = el('button', 'g-dx-btn', 'Inspect DX');
dxBtn.type = 'button';
dxBtn.setAttribute('aria-expanded', 'false');
const dxCode = el('code', '');
const dx = el('div', 'g-dx', el('pre', 'g-dx-code', dxCode));
dx.hidden = true;
const theme = el('div', 'g-theme');
theme.setAttribute('role', 'group');
theme.setAttribute('aria-label', 'Theme');
bar.append(homeLink, prev, next, el('div', 'g-jump-wrap', jumpBtn, jump), tabs, el('span', 'g-bar-gap'), el('div', 'g-dx-wrap', dxBtn, dx), theme);

for (const s of CATALOG) {
  const a = el('a', 'g-jump-link', el('span', 'g-jump-id', s.id), el('span', 'g-jump-title', s.title), el('span', 'g-badge', groupLabel(s.group)));
  a.href = href(s.id);
  a.dataset.id = s.id;
  a.dataset.search = `${s.id} ${s.title} ${s.group} ${s.charts.join(' ')}`.toLowerCase();
  jumpList.append(el('li', 'g-jump-item', a));
}
search.addEventListener('input', () => {
  const q = search.value.trim().toLowerCase();
  for (const a of jumpList.querySelectorAll<HTMLAnchorElement>('.g-jump-link')) a.parentElement!.hidden = !!q && !a.dataset.search!.includes(q);
});
const toggle = (btn: HTMLButtonElement, pop: HTMLElement, open = pop.hidden) => {
  pop.hidden = !open;
  btn.setAttribute('aria-expanded', String(open));
};
jumpBtn.addEventListener('click', () => { toggle(jumpBtn, jump); if (!jump.hidden) search.focus(); });
dxBtn.addEventListener('click', () => toggle(dxBtn, dx));
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (!jump.hidden) { toggle(jumpBtn, jump, false); jumpBtn.focus(); }
  if (!dx.hidden) { toggle(dxBtn, dx, false); dxBtn.focus(); }
});

function syncBar(def: ShowcaseDefinition | null, active: string): void {
  const entry = current();
  const i = entry ? CATALOG.indexOf(entry) : -1;
  const n = CATALOG.length;
  prev.href = href(CATALOG[(i - 1 + n) % n]!.id);
  next.href = href(CATALOG[(i + 1) % n]!.id);
  for (const a of jumpList.querySelectorAll<HTMLAnchorElement>('.g-jump-link')) {
    if (a.dataset.id === entry?.id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  jumpBtn.textContent = entry ? `${entry.id} · ${entry.site}` : 'Jump to site';
  dxBtn.hidden = !entry;
  dxCode.textContent = entry ? entry.dx : '';
  tabs.replaceChildren(...(def && def.pages.length > 1 ? def.pages.map(p => {
    const a = el('a', 'g-tab', p.title);
    a.href = href(def.id, p.id, route.filter);
    if (p.id === active) a.setAttribute('aria-current', 'page');
    return a;
  }) : []));
  toggle(jumpBtn, jump, false);
  toggle(dxBtn, dx, false);
}

// --- route stylesheets ----------------------------------------------------------------------------------------------
// shell.css carries only the bar and the Axylo base; each showcase's sheet is a same-origin <link> (never a style
// element, so the strict CSP holds) appended after it. The stage swaps only once the new sheet has loaded, so a page
// never paints unstyled; a sheet that fails still lets the page mount rather than hang. At most one sheet is pending:
// navigating again drops it, and the active sheet is replaced only when the next stage is committed.
interface Sheet { readonly href: string; readonly link: HTMLLinkElement; readonly ready: Promise<void> }
const ROUTE_CSS: Readonly<Record<string, string>> = typeof __GALLERY_ROUTE_CSS__ === 'undefined' ? {} : __GALLERY_ROUTE_CSS__;
let activeSheet: Sheet | null = null;
let pendingSheet: Sheet | null = null;

function requestSheet(href: string | undefined): Sheet | null {
  if (pendingSheet && pendingSheet.href !== href) { pendingSheet.link.remove(); pendingSheet = null; }
  if (!href) return null;
  if (activeSheet?.href === href) return activeSheet;
  if (pendingSheet) return pendingSheet;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  link.dataset.route = '';
  const ready = new Promise<void>(resolve => {
    link.addEventListener('load', () => resolve(), { once: true });
    link.addEventListener('error', () => resolve(), { once: true });
  });
  document.head.append(link);
  pendingSheet = { href, link, ready };
  return pendingSheet;
}

function commitSheet(sheet: Sheet | null): void {
  if (pendingSheet && pendingSheet !== sheet) pendingSheet.link.remove();
  pendingSheet = null;
  if (activeSheet && activeSheet !== sheet) activeSheet.link.remove();
  activeSheet = sheet;
}

// --- stage ----------------------------------------------------------------------------------------------------------
function teardown(): void {
  if (dispose) { try { dispose(); } catch { /* the next page still mounts */ } }
  dispose = null;
  listeners = new Set();
  mounted = '';
}

function home(): void {
  teardown();
  commitSheet(null);
  syncBar(null, '');
  const sections = GROUPS.map(g => el('section', 'g-group',
    el('h2', 'g-group-head', g.label),
    el('ol', 'g-tiles', ...CATALOG.filter(s => s.group === g.id).map(s => {
      const a = el('a', 'g-tile', el('span', 'g-tile-id', s.id), el('span', 'g-tile-site', s.site), el('span', 'g-tile-title', s.title.split(' — ')[1] ?? s.title),
        el('span', 'g-badge', g.label), el('span', 'g-tile-meta', s.charts.join(' · ')), el('span', 'g-tile-meta', s.features.join(' · ')));
      a.href = href(s.id);
      return el('li', 'g-tile-item', a);
    }))));
  main.className = 'g-main g-main--home';
  main.replaceChildren(el('header', 'g-hero', el('h1', 'g-h1', 'Axylo · 30 Real-World Recreations + Chart Lab'),
    el('p', 'g-lede', 'Full-bleed pages inspired by real products. Each one owns its layout, palette and type; Axylo draws the charts.')), ...sections);
  document.title = 'Axylo · 30 Real-World Recreations + Chart Lab';
}

function notice(entry: ShowcaseEntry, text: string): void {
  teardown();
  commitSheet(null);
  main.className = 'g-main g-main--home';
  main.replaceChildren(el('header', 'g-hero', el('p', 'g-eyebrow', `${entry.id} · ${groupLabel(entry.group)}`), el('h1', 'g-h1', entry.title),
    el('p', 'g-lede', `Planned: ${entry.charts.join(', ')} with ${entry.features.join(', ')}.`)), el('div', 'g-empty', el('p', '', text)));
  document.title = `${entry.title} · Axylo Gallery`;
}

async function show(): Promise<void> {
  const mine = ++token;
  const entry = current();
  if (!entry) { home(); return; }
  const sheet = requestSheet(ROUTE_CSS[entry.folder]);
  const [def] = await Promise.all([loadShowcase(entry), sheet?.ready]);
  // A newer navigation owns the pending sheet now (it kept it if the route is the same, or dropped it).
  if (mine !== token) return;
  if (!def || def.stub) { syncBar(null, ''); notice(entry, 'This recreation has not been built yet.'); return; }
  const page = def.pages.find(p => p.id === route.page) ?? def.pages[0]!;
  const key = `${def.id}/${page.id}`;
  syncBar(def, page.id);
  if (key === mounted) { commitSheet(sheet); return; }
  teardown();
  commitSheet(sheet);
  // The page root is the only thing the shell owns below the bar, and it carries no visual rules of its own.
  const root = el('div', 'g-page');
  root.dataset.page = key;
  root.dataset.showcase = def.id;
  main.className = 'g-main g-main--bleed';
  main.replaceChildren(root);
  const ctx: PageContext = {
    root,
    get filter() { return route.filter; },
    setFilter(k, v) {
      route = replaceFilter(route, k, v);
      for (const a of tabs.querySelectorAll<HTMLAnchorElement>('.g-tab')) a.href = formatRoute({ ...parseRoute(a.getAttribute('href') ?? ''), filter: route.filter });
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
  const nextRoute = parseRoute(location.hash);
  const pageChanged = nextRoute.showcase !== route.showcase || nextRoute.page !== route.page;
  route = nextRoute;
  if (pageChanged) { mounted = ''; void show().then(() => main.focus({ preventScroll: false })); }
  else for (const l of [...listeners]) l(route.filter);
}

// The skip link's fragment would be read as a route, so it moves focus itself.
document.querySelector('.g-skip')?.addEventListener('click', e => { e.preventDefault(); main.focus(); });

mountThemeSwitch(theme);
addEventListener('hashchange', onHash);
void show();
