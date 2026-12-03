// Director-run Chrome gate for the gallery (plan §3.3). Not run in worker lanes or under the sandbox.
// Usage: node apps/gallery/build.mjs && node apps/gallery/test/gallery-gate.mjs [--chrome /path/to/chrome] [--only 01,30] [--out <dir>]
//
// For every built showcase page, in 1440×900 light / dark / forced colors, 390×844 light and light with reduced
// motion, it asserts: 0 console errors, page errors and CSP violations; 0 `<style>` elements in the live DOM and open
// shadow roots (at rest and after interaction). `style=` attributes are counted and reported but not failed: the
// tooltip positions itself through CSSOM (`el.style.transform`), which `style-src 'self'` allows, and any markup-level
// inline style would surface as a CSP violation anyway. 0 axe-core WCAG 2.2 A/AA
// violations; 0 requests off the local origin. On each chart it moves a real pointer over a mark, clicks it,
// tabs in and drives ArrowRight / Enter / Escape, checking that a reading appears and focus comes back.
// While the pointer still rests on the mark it also checks the hover state: a visible tooltip must not show raw epoch
// milliseconds and must pass axe color-contrast (plus a computed text/background ratio), no visible SVG <text> may
// overflow its <svg> by more than 2px, and donut/pie plots must never draw a vertical crosshair or scrub guide.
// Writes one screenshot per load plus a JSON report (default apps/gallery/dist/gate, git-ignored); exits 1 on any failure. A skipped page is a failure.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';
import { serve } from '../serve.mjs';

const require = createRequire(import.meta.url);
const here = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const outDir = path.resolve(arg('--out') ?? path.join(here, 'dist', 'gate'));
const only = arg('--only')?.split(',');
const chromePath = arg('--chrome') ?? process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
const axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

if (!fs.existsSync(path.join(here, 'dist/index.html'))) { console.error('gate: build first (node apps/gallery/build.mjs)'); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });

const MODES = [
  { id: 'light', viewport: { width: 1440, height: 900 }, theme: 'light' },
  { id: 'dark', viewport: { width: 1440, height: 900 }, theme: 'dark', colorScheme: 'dark' },
  { id: 'forced', viewport: { width: 1440, height: 900 }, theme: 'light', forcedColors: 'active' },
  { id: 'mobile', viewport: { width: 390, height: 844 }, theme: 'light', isMobile: true, hasTouch: true },
  { id: 'reduced', viewport: { width: 1440, height: 900 }, theme: 'light', reducedMotion: 'reduce' },
];

const server = await serve({ port: 0, dir: path.join(here, 'dist') });
const origin = new URL(server.url).origin;
const browser = await chromium.launch({ executablePath: chromePath, args: ['--force-device-scale-factor=1', '--lang=en-US'] });
const version = browser.version();
const failures = [];
const report = { chrome: version, url: server.url, loads: [] };
const fail = (where, what) => { failures.push(`${where}: ${what}`); };

/** Discovers showcases and their pages from the running gallery itself, so nothing is hand-listed here. */
async function discover() {
  const page = await browser.newPage();
  await page.goto(server.url);
  const ids = await page.$$eval('.g-jump-link', as => as.map(a => a.dataset.id));
  const routes = [];
  for (const id of ids) {
    if (only && !only.includes(id)) continue;
    await page.goto(`${server.url}#/${id}`);
    await page.waitForSelector('.g-page, .g-empty');
    if (!(await page.$('.g-page'))) continue; // a slot whose showcase has not landed
    const tabs = await page.$$eval('.g-tab', as => as.map(a => a.getAttribute('href')));
    // Single-page showcases have no tab strip; their one page is the showcase route itself.
    const pageIds = await page.$eval('.g-page', p => p.dataset.page ?? '');
    if (!tabs.length) routes.push({ id, href: `#/${encodeURIComponent(id)}/${encodeURIComponent(pageIds.split('/')[1] ?? '')}` });
    for (const href of tabs) routes.push({ id, href });
  }
  await page.close();
  return routes;
}

// Route CSS split: shell.css is the only eager sheet; a showcase's own sheet is one hashed same-origin <link> appended
// after it, fully loaded before its page is on the stage. Keyed by folder, which starts with the showcase id.
const routeCss = JSON.parse(fs.readFileSync(path.join(here, 'dist/routes/manifest.json'), 'utf8'));
const routeSheetFor = id => Object.entries(routeCss).find(([folder]) => folder.startsWith(`${id}-`))?.[1]?.replace(/^\.\//, '') ?? null;
const sheetProbe = () => {
  const links = [...document.querySelectorAll('link[rel="stylesheet"]')];
  return {
    hrefs: links.map(l => new URL(l.href).pathname.replace(/^.*?\/(shell\.css|routes\/.*)$/, '$1')),
    unloaded: links.filter(l => !l.sheet).length,
    showcase: document.querySelector('.g-page')?.dataset.showcase ?? null,
  };
};
function checkSheets(where, s, id) {
  const want = routeSheetFor(id);
  const expected = want ? ['shell.css', want] : ['shell.css'];
  if (s.hrefs.join(' ') !== expected.join(' ')) fail(where, `stylesheets [${s.hrefs.join(', ')}], expected [${expected.join(', ')}]`);
  if (s.unloaded) fail(where, `${s.unloaded} stylesheet(s) not loaded while the page is mounted`);
}

/** Rapid navigation, deep link and back/forward: the stage must end on the last route with only its sheet linked. */
async function navigationCheck(ids) {
  if (ids.length < 3) return;
  const [a, b, c] = ids;
  const page = await browser.newPage();
  const where = 'navigation';
  page.on('pageerror', e => fail(where, `pageerror: ${e.message}`));
  // Each route's sheet is held back so a stale load is still in flight when the next navigation lands.
  await page.route('**/routes/*.css', async r => { await new Promise(res => setTimeout(res, 150)); await r.continue(); });
  // Mount-time guard: whenever a page is put on the stage, its sheet must already be parsed.
  await page.addInitScript(() => {
    window.__unstyled = [];
    new MutationObserver(records => {
      const p = records.flatMap(r => [...r.addedNodes]).find(n => n.nodeType === 1 && n.classList.contains('g-page'));
      if (p && [...document.querySelectorAll('link[data-route]')].some(l => !l.sheet)) window.__unstyled.push(p.dataset.page);
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto(`${server.url}#/${a}`);
  await page.waitForSelector(`.g-page[data-showcase="${a}"]`);
  checkSheets(`${where} deep link ${a}`, await page.evaluate(sheetProbe), a);
  await page.evaluate(([x, y]) => { location.hash = `#/${x}`; setTimeout(() => { location.hash = `#/${y}`; }, 20); }, [b, c]);
  await page.waitForSelector(`.g-page[data-showcase="${c}"]`);
  await page.waitForTimeout(500);
  const rapid = await page.evaluate(sheetProbe);
  if (rapid.showcase !== c) fail(where, `after ${a} -> ${b} -> ${c} the stage shows ${rapid.showcase}`);
  checkSheets(`${where} rapid ${a}->${b}->${c}`, rapid, c);
  await page.goBack();
  await page.waitForSelector(`.g-page[data-showcase="${b}"]`);
  await page.waitForTimeout(300);
  checkSheets(`${where} back to ${b}`, await page.evaluate(sheetProbe), b);
  await page.goForward();
  await page.waitForSelector(`.g-page[data-showcase="${c}"]`);
  await page.waitForTimeout(300);
  checkSheets(`${where} forward to ${c}`, await page.evaluate(sheetProbe), c);
  await page.evaluate(() => { location.hash = '#/'; });
  await page.waitForSelector('.g-tiles');
  const home = await page.evaluate(sheetProbe);
  if (home.hrefs.join(' ') !== 'shell.css') fail(where, `home keeps stylesheets [${home.hrefs.join(', ')}]`);
  for (const p of await page.evaluate(() => window.__unstyled)) fail(where, `page ${p} mounted before its stylesheet loaded`);
  await page.close();
}

const inlineStyleProbe = () => {
  let styles = 0, attrs = 0;
  const visit = root => {
    styles += root.querySelectorAll('style').length;
    attrs += root.querySelectorAll('[style]').length;
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) visit(el.shadowRoot);
  };
  visit(document);
  return { styles, attrs };
};

// 13-digit Unix milliseconds rendered through a grouping formatter, e.g. 1,764,828,000,000 (2023–2027 range).
const EPOCH_TEXT = /\b1[67]\d{2},\d{3},\d{3},\d{3}\b/;
// An unrounded float such as 2,007.8333333333333: data or formatter leaked binary noise into the tooltip.
const FLOAT_NOISE_TEXT = /\d\.\d{6,}/;

/** Runs in the page while the pointer rests on a mark. Pure DOM reads; no layout writes. */
const hoverProbe = plot => {
  const visible = el => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const parse = c => {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return { r, g, b, a };
  };
  const lum = ({ r, g, b }) => {
    const ch = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
  };
  // The first opaque-enough background walking up from the element; transparent layers fall through to the page.
  const backgroundOf = el => {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c && c.a >= 0.5) return c;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  };
  const figure = plot.closest('figure') ?? plot.parentElement;
  const tips = [...document.querySelectorAll('.axylo-tooltip')].filter(visible);
  const tooltips = tips.map(tip => {
    const text = tip.textContent ?? '';
    let worst = Infinity;
    for (const n of [tip, ...tip.querySelectorAll('*')]) {
      if (![...n.childNodes].some(c => c.nodeType === 3 && c.textContent.trim())) continue;
      const fg = parse(getComputedStyle(n).color);
      if (!fg) continue;
      const bg = backgroundOf(n);
      const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
      worst = Math.min(worst, (hi + 0.05) / (lo + 0.05));
    }
    return { text: text.trim().slice(0, 200), contrast: worst };
  });
  const overflow = [];
  for (const svg of (figure ?? plot).querySelectorAll('svg')) {
    const box = svg.getBoundingClientRect();
    if (box.width < 10) continue;
    for (const t of svg.querySelectorAll('text')) {
      if (!visible(t) || !t.textContent.trim()) continue;
      const r = t.getBoundingClientRect();
      const over = Math.max(box.left - r.left, r.right - box.right, box.top - r.top, r.bottom - box.bottom);
      if (over > 2) overflow.push(`"${t.textContent.trim().slice(0, 40)}" by ${over.toFixed(1)}px`);
    }
  }
  const radial = !!(figure ?? plot).querySelector('.axylo-arc');
  const guides = radial
    ? [...(figure ?? plot).querySelectorAll('.axylo-crosshair, .axylo-scrub-guide')].filter(l => {
        if (!visible(l)) return false;
        const r = l.getBoundingClientRect();
        return r.height > 4 && r.width <= 2;
      }).length
    : 0;
  return { tooltips, overflow, radial, guides };
};

async function checkHover(page, where, i, svg) {
  const handle = await svg.elementHandle();
  if (!handle) return;
  const h = await handle.evaluate(hoverProbe).catch(e => ({ error: e.message }));
  if (h.error) { fail(where, `chart ${i}: hover probe failed: ${h.error}`); return; }
  for (const t of h.tooltips) {
    if (EPOCH_TEXT.test(t.text)) fail(where, `chart ${i}: tooltip shows a raw epoch timestamp: "${t.text}"`);
    if (FLOAT_NOISE_TEXT.test(t.text)) fail(where, `chart ${i}: tooltip shows an unrounded float with 6+ fractional digits: "${t.text.slice(0, 80)}"`);
    if (t.contrast < 4.5) fail(where, `chart ${i}: tooltip text contrast ${t.contrast.toFixed(2)}:1 < 4.5:1 ("${t.text.slice(0, 60)}")`);
  }
  for (const o of h.overflow) fail(where, `chart ${i}: SVG text overflows its <svg> ${o}`);
  if (h.radial && h.guides) fail(where, `chart ${i}: donut/pie draws ${h.guides} vertical crosshair line(s) on hover`);
  // axe sees the tooltip only while it is shown, so color-contrast runs now, scoped to the visible tooltips.
  if (h.tooltips.length) {
    const injected = await page.evaluate(() => !!window.axe);
    if (!injected) await page.evaluate(`${axeSource}\n;true`).catch(e => fail(where, `could not inject axe-core: ${e.message}`));
    const bad = await page.evaluate(async () => {
      if (!window.axe) return null;
      const tips = [...document.querySelectorAll('.axylo-tooltip')].filter(t => t.getBoundingClientRect().width > 0);
      if (!tips.length) return [];
      const r = await window.axe.run({ include: tips }, { runOnly: { type: 'rule', values: ['color-contrast'] } });
      return r.violations.flatMap(v => v.nodes.map(n => n.failureSummary?.split('\n').pop()?.trim() ?? v.id));
    }).catch(e => [`axe error: ${e.message}`]);
    if (bad === null) fail(where, `chart ${i}: axe-core unavailable for tooltip contrast`);
    else for (const b of bad) fail(where, `chart ${i}: tooltip axe color-contrast: ${b}`);
  }
}

async function probeCharts(page, where) {
  // Bespoke full-bleed pages may skip the kit's .g-chart host, so the figure itself is the probe target; a host that wraps one is not counted twice.
  const charts = page.locator('.g-page .axylo-figure, .g-page [data-axylo-chart]:not(:has(.axylo-figure)), .g-page .g-chart:not(:has(.axylo-figure))');
  const count = await charts.count();
  let probed = 0;
  for (let i = 0; i < count; i++) {
    // A click or Enter can remount the page. Resolve the same slot on demand.
    const host = charts.nth(i);
    const svg = host.locator('svg').first();
    if (!(await svg.count())) continue; // edge-state cards may render a message instead of a plot
    const box = await svg.boundingBox();
    if (!box || box.width < 10) continue;
    await host.scrollIntoViewIfNeeded();
    const b = await svg.boundingBox();
    // A real pointer: move across the plot centre band so some mark is under it.
    for (const fx of [0.5, 0.35, 0.65]) await page.mouse.move(b.x + b.width * fx, b.y + b.height * 0.55, { steps: 4 });
    // Let the tooltip's rAF positioning and any fade-in settle before reading the hover state.
    await page.waitForTimeout(120);
    await checkHover(page, where, i, svg);
    await page.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.55);
    const focusable = host.locator('svg[tabindex="0"]').first();
    if (await focusable.count()) {
      await focusable.focus();
      await page.keyboard.press('ArrowRight');
      const { reading, empty } = await focusable.evaluate(plot => {
        const figure = plot.closest('figure');
        const panel = plot.closest('.g-card');
        return {
          reading: figure?.querySelector('[aria-live]')?.textContent?.trim() ?? '',
          empty: !!figure?.querySelector('.axylo-empty, .axylo-message') || !!panel?.hasAttribute('data-expect-empty'),
        };
      });
      await page.keyboard.press('Enter');
      // Some activations deliberately focus a linked chart. Escape must keep focus on that active plot.
      const [activePlot] = await charts.locator('svg[tabindex="0"]:focus').elementHandles();
      await page.keyboard.press('Escape');
      if (!activePlot) fail(where, `chart ${i}: focus left the charts after Enter`);
      else {
        if (!(await activePlot.evaluate(plot => plot.isConnected && plot.matches(':focus')))) {
          fail(where, `chart ${i}: focus left the chart after Escape`);
        }
        await activePlot.dispose();
      }
      if (!reading && !empty) fail(where, `chart ${i}: no live reading after keyboard focus`);
    } else fail(where, `chart ${i}: no keyboard-focusable element`);
    probed++;
  }
  return probed;
}

const routes = await discover();
if (!routes.length) fail('discover', 'no showcase pages found');
await navigationCheck([...new Set(routes.map(r => r.id))].filter(id => routeSheetFor(id)).slice(0, 3));
for (const mode of MODES) {
  const context = await browser.newContext({
    viewport: mode.viewport, deviceScaleFactor: 1, locale: 'en-US', timezoneId: 'UTC',
    colorScheme: mode.colorScheme ?? 'light', forcedColors: mode.forcedColors ?? 'none', reducedMotion: mode.reducedMotion ?? 'no-preference',
    isMobile: mode.isMobile ?? false, hasTouch: mode.hasTouch ?? false,
  });
  await context.addInitScript(theme => {
    try { localStorage.setItem('axylo-gallery-theme', theme); } catch { /* ignore */ }
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', e => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  }, mode.theme);
  for (const route of routes) {
    const where = `${mode.id} ${route.href}`;
    const page = await context.newPage();
    const errors = [];
    page.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    page.on('request', r => { const u = new URL(r.url()); if (u.origin !== origin && u.protocol !== 'data:' && u.protocol !== 'blob:') errors.push(`external request: ${r.url()}`); });
    await page.goto(`${server.url}${route.href}`);
    await page.waitForSelector('.g-page');
    await page.waitForTimeout(400);
    const rest = await page.evaluate(inlineStyleProbe);
    checkSheets(where, await page.evaluate(sheetProbe), route.id);
    const probed = await probeCharts(page, where);
    const after = await page.evaluate(inlineStyleProbe);
    // Exercise the shared filter where the page has one, then re-check.
    const filter = await page.$('.g-filters .g-seg-btn:nth-child(2)');
    if (filter) { await filter.click(); await page.waitForTimeout(200); }
    const filtered = await page.evaluate(inlineStyleProbe);
    // Injected through the DevTools protocol, which the page's CSP does not govern; an inline <script> would be
    // (rightly) blocked and would also count as a violation.
    await page.evaluate(`${axeSource}\n;true`).catch(e => fail(where, `could not inject axe-core: ${e.message}`));
    const axeDetails = await page.evaluate(async () => {
      if (!window.axe) return null;
      const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
      return r.violations.map(v => ({ id: v.id, targets: v.nodes.map(n => n.target) }));
    });
    const axe = axeDetails?.map(v => `${v.id} (${v.targets.length})`) ?? null;
    const csp = await page.evaluate(() => window.__csp);
    const shot = path.join(outDir, `${route.id}-${route.href.split('/')[2]?.split('?')[0] ?? 'p'}-${mode.id}.png`);
    await page.screenshot({ path: shot, fullPage: true });
    for (const e of errors) fail(where, e);
    for (const v of csp) fail(where, `CSP violation ${v}`);
    for (const [label, s] of [['rest', rest], ['interaction', after], ['filtered', filtered]]) {
      if (s.styles) fail(where, `${s.styles} <style> element(s) at ${label}`);
      // CSSOM-set styles (tooltip transform) are allowed under style-src 'self'; recorded in the report only.
    }
    if (axe === null) fail(where, 'axe-core did not run');
    else for (const v of axe) fail(where, `axe ${v}`);
    // Pages whose primary content is server-rendered or custom-element widgets still need one probeable chart.
    if (!probed) fail(where, 'no chart could be probed');
    // The "Inspect DX" button must exist in the launcher bar.
    const dx = await page.$('.g-dx-btn');
    if (!dx) fail(where, 'missing "Inspect DX" button');
    report.loads.push({ mode: mode.id, route: route.href, probed, rest, after, filtered, axe, axeDetails, errors, csp, screenshot: path.relative(here, shot) });
    await page.close();
  }
  await context.close();
}

await browser.close();
await server.close();
report.failures = failures;
fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
console.log(`gate: Chrome ${version}, ${report.loads.length} loads over ${routes.length} pages × ${MODES.length} modes`);
console.log(`gate: report and screenshots in ${path.relative(process.cwd(), outDir)}`);
if (failures.length) {
  console.error(`gate: FAIL ${failures.length} problem(s)`);
  for (const f of failures.slice(0, 200)) console.error(`  ${f}`);
  process.exit(1);
}
console.log('gate: PASS');
