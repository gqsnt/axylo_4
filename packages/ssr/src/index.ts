// @axylo/ssr: zero-DOM, zero-dependency, strict-CSP server-side rendering for axylo drivers.
import type { ChartDriver, Diagnostic, DiagnosticSink, RenderEnv } from 'axylo/shell';
import { compact, type CompactOptions } from 'axylo/charts/compact';
import { serializeTable, prepareDriver, renderTableHtml, resolveFigureLabel, type TableHtmlOptions } from './table.js';
import { escapeAttr, escapeText, SVG_NS, VirtualDocument, VirtualElement } from './vdom.js';

export { renderTableHtml, VirtualDocument, VirtualElement };
export type { TableHtmlOptions };
export type { VirtualBBox, VirtualClassList, VirtualDocumentOptions, VirtualRect, VirtualStyle } from './vdom.js';

const DIRTY_ALL = 31;
let ssrIdCounter = 0;

export interface SsrOptions {
  readonly width?: number;
  readonly height?: number;
  readonly dpr?: number;
  readonly locale?: string;
  readonly forcedColors?: boolean;
  readonly themeValues?: Readonly<Record<string, string>>;
  readonly includeTable?: boolean;
  readonly maxTableRows?: number;
  readonly idPrefix?: string;
  readonly sink?: DiagnosticSink;
}

export interface SsrResult {
  readonly html: string;
  readonly svg: string;
  readonly summary: string;
  readonly diagnostics: readonly Diagnostic[];
}

/** Rewrites driver-generated SVG IDs (e.g. clipPath) to deterministic prefix-scoped IDs. */
function normalizeSvgIds(root: VirtualElement, prefix: string): void {
  const idMap = new Map<string, string>();
  const nodes: VirtualElement[] = [];
  const walk = (el: VirtualElement): void => {
    nodes.push(el);
    const id = el.getAttribute('id');
    if (id && !idMap.has(id)) {
      const next = `${prefix}-id-${idMap.size}`;
      idMap.set(id, next);
      el.setAttribute('id', next);
    }
    for (let i = 0; i < el.children.length; i++) walk(el.children[i]!);
  };
  walk(root);
  if (idMap.size === 0) return;

  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i]!;
    for (const [key, value] of el.attrEntries()) {
      if (key === 'id') continue;
      if ((key === 'href' || key === 'xlink:href') && value.startsWith('#')) {
        const mapped = idMap.get(value.slice(1));
        if (mapped) el.setAttribute(key, `#${mapped}`);
      } else if (value.includes('url(#')) {
        const replaced = value.replace(/url\(#([^)]+)\)/g, (m, ref: string) => {
          const mapped = idMap.get(ref);
          return mapped ? `url(#${mapped})` : m;
        });
        if (replaced !== value) el.setAttribute(key, replaced);
      }
    }
  }
}

/**
 * Server locales arrive as `en_US`, a raw Accept-Language value or an empty string; Intl throws a RangeError on
 * each, which would turn one malformed request header into a failed page. Falls back to English.
 */
function safeLocale(locale: string): string {
  try {
    return Intl.getCanonicalLocales(locale.trim().replace('_', '-'))[0]!;
  } catch {
    return 'en';
  }
}

export function renderToString<O, S, P, D = never>(
  driver: ChartDriver<O, S, P, D>,
  options: O,
  ssrOpts?: SsrOptions,
): SsrResult {
  const { state, diagnostics } = prepareDriver(driver, options, ssrOpts?.sink);

  // A size parsed from a request (`Number(query.w)`) is NaN when the parameter is absent; written through, it
  // becomes `width="NaN"` and NaN geometry in every mark, so a size that is not a number is the default.
  const width = Number.isFinite(ssrOpts?.width) ? ssrOpts!.width! : 640;
  const height = Number.isFinite(ssrOpts?.height) ? ssrOpts!.height! : 360;
  const dpr = ssrOpts?.dpr ?? 1;
  const given = ssrOpts?.locale ?? 'en';
  const locale = safeLocale(given);
  const forcedColors = ssrOpts?.forcedColors ?? false;
  const themeValues = ssrOpts?.themeValues ?? {};
  const idPrefix = ssrOpts?.idPrefix;
  const summaryId = idPrefix !== undefined ? `${idPrefix}-summary` : `axylo-ssr-${++ssrIdCounter}`;

  const doc = new VirtualDocument({ locale, dpr });
  const label = resolveFigureLabel(options, driver.kind);
  const summaryText = driver.summary(state);

  const stage = doc.createElement('div');
  stage.className = 'axylo-stage';

  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'axylo-svg');
  svg.setAttribute('tabindex', '0');
  svg.setAttribute('role', 'application');
  svg.setAttribute('aria-roledescription', 'chart');
  // Same accessible name as the client skeleton (shell/dom.ts), so hydration does not change what screen readers announce.
  svg.setAttribute('aria-label', label || 'Interactive chart');
  svg.clientWidth = width;
  svg.clientHeight = height;

  stage.append(svg);

  const env: RenderEnv = {
    width,
    height,
    dpr,
    locale,
    theme: { values: themeValues, forcedColors },
  };
  driver.measureAndRender(state, env, svg as unknown as SVGSVGElement, DIRTY_ALL);

  svg.setAttribute('xmlns', SVG_NS);
  if (!svg.hasAttribute('width')) svg.setAttribute('width', String(width));
  if (!svg.hasAttribute('height')) svg.setAttribute('height', String(height));
  if (!svg.hasAttribute('viewBox')) svg.setAttribute('viewBox', `0 0 ${width} ${height}`);

  if (idPrefix !== undefined) normalizeSvgIds(svg, idPrefix);

  // The standalone SVG and the figure share these exact bytes, including normalized fragment IDs.
  const stageHtml = stage.toHTML();
  // Text and attribute values are escaped, so a literal opening SVG tag can only start a child.
  // Custom drivers may decorate the stage or draw siblings; in that case serialize the requested root itself.
  const svgHtml = stage.children.length === 1 && stage.firstElementChild === svg
    ? stageHtml.slice(stageHtml.indexOf('<svg'), -'</div>'.length)
    : svg.toHTML();
  const id = escapeAttr(summaryId);
  const hidden = 'axylo-sr axylo-visually-hidden';
  const table = ssrOpts?.includeTable
    ? serializeTable(driver, state, `${label} data`, ssrOpts.maxTableRows ?? 500, hidden)
    : '';
  return {
    html: `<figure class="axylo axylo-figure" role="figure" aria-label="${escapeAttr(label)}" aria-describedby="${id}" data-axylo-ssr="1" data-axylo-driver="${escapeAttr(`${driver.kind} ${dpr} ${given}`)}"><p class="${hidden}" id="${id}">${escapeText(summaryText)}</p>${stageHtml}${table}<div class="${hidden}" aria-live="polite" aria-atomic="true"></div></figure>`,
    svg: svgHtml,
    summary: summaryText,
    diagnostics,
  };
}

export function renderCompactToString(
  options: CompactOptions,
  ssrOpts?: { readonly dpr?: number },
): string {
  const doc = new VirtualDocument({ dpr: ssrOpts?.dpr ?? 1 });
  const host = doc.createElement('div');
  host.clientWidth = options.width ?? 120;
  host.clientHeight = options.height ?? 32;
  const handle = compact(host as unknown as HTMLElement, options);
  const svg = host.firstElementChild;
  if (svg) svg.setAttribute('xmlns', SVG_NS);
  const html = svg ? svg.toHTML() : '';
  handle.destroy();
  return html;
}
