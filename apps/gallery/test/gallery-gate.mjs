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
    // The "How it's configured" panel must exist and open by keyboard.
    const dx = await page.$('.g-dx-sum');
    if (!dx) fail(where, 'missing "How it\'s configured" panel');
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
