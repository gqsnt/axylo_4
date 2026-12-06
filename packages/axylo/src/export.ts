/**
 * Standalone SVG, PNG and CSV from a mounted `axylo/shell` chart (`axylo/export`).
 *
 * A target is a chart handle from `mount` or any chart function, or the element it was mounted on (or an
 * element inside it). Nothing here needs the accessibility table to have been opened.
 *
 * CSV: every row the driver's table describes, not one page. Charts whose adopted state holds aligned numeric
 * columns (x plus one column per series, as line and area do) are written from those columns with
 * round-trip number text, so no precision is lost to the reader's display formatter; streamed rows the chart
 * has committed are included. Other drivers (and custom drivers) are written from their table, cell for cell.
 * A text cell a spreadsheet would run as a formula (a label such as `=HYPERLINK(...)` or `@SUM(...)`) is
 * written with a leading apostrophe so it opens as text; numbers, negative ones included, are untouched.
 *
 * SVG: a clone of the chart's own stage with the paint each element computes in its document (fill, stroke,
 * text styles) written as attributes, so the file renders the same without the page's CSS custom properties.
 * Fragment ids are renamed per export, so two files inlined into one page never share an id, and a chart whose
 * surface is not white carries that surface as a backdrop, so light text stays legible on a white viewer.
 */
import type { ShellChartBase } from './shell/contracts.js';
import { internalsOf, rawNumber, retired, type MountInternals } from './shell/runtime.js';

export type ExportTarget = ShellChartBase<never, unknown> | Element;

export interface PngOptions {
  /** Device pixels per CSS pixel (default 2). */
  readonly scale?: number;
  /** Fill painted under the chart (default none: transparent). */
  readonly background?: string;
}

export interface SvgOptions {
  /**
   * Fill of a backdrop drawn behind the chart; 'none' or 'transparent' draws none. Default: the chart's
   * resolved surface (`--axylo-background`, `--axylo-backdrop`, then the theme default) unless that is white
   * or transparent, so a dark chart stays legible in a viewer whose canvas is white and a light one stays
   * transparent.
   */
  readonly background?: string;
}

const PAINT = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'paint-order', 'opacity', 'fill-opacity', 'stroke-opacity', 'font-family', 'font-size', 'font-weight', 'text-anchor', 'dominant-baseline', 'visibility', 'clip-path', 'stop-color', 'stop-opacity'];
// Baked like PAINT, but only where the value differs from what the element inherits (the initial value on the
// stage, and for `unicode-bidi`, which does not inherit), so a left-to-right chart without markers gains nothing.
const QUIET: Record<string, string> = { direction: 'ltr', 'unicode-bidi': 'normal', 'font-variant-numeric': 'normal', 'marker-start': 'none', 'marker-mid': 'none', 'marker-end': 'none' };
const SVG_NS = 'http://www.w3.org/2000/svg';
// No backdrop: nothing resolved, fully transparent (a fourth component of 0, which only `rgba(` and the slash
// forms carry: `rgb(0, 0, 0)` is opaque black), or the white a viewer's canvas already is.
const NO_BACKDROP = /^$|^(none|transparent|rgb\(255, 255, 255\))$|^rgba\(.*, ?0\)$|\/ ?0\)$/;
// Module counters restart in every tab and session, so the chart number alone would repeat across files.
let session: string | undefined;
let charts: WeakMap<Element, number> | undefined;
let mounted = 0;

function resolve(target: ExportTarget): MountInternals {
  let inner = internalsOf(target);
  let e = 'parentElement' in target ? (target as Element).parentElement : null;
  for (; !inner && e; e = e.parentElement) inner = internalsOf(e);
  // <axylo-chart shadow> mounts on a wrapper inside its own shadow root, which no walk up from the element
  // reaches, so the element that works as a target in light DOM would stop working when `shadow` is set.
  for (const child of Array.from((target as Partial<Element>).shadowRoot?.children ?? [])) inner ??= internalsOf(child);
  if (!inner) throw new Error(__DEV__ && retired(target) ? 'axylo/export: not a mounted chart (it was destroyed)' : 'axylo/export: not a mounted chart');
  return inner;
}

export interface CsvOptions {
  /**
   * 'escape' (default) writes a leading apostrophe before a text cell that opens with `=`, `+`, `-`, `@`, tab
   * or carriage return, which spreadsheets otherwise evaluate. 'keep' writes labels verbatim, for a file that
   * only a parser will read.
   */
  readonly formulas?: 'escape' | 'keep';
}

const QUOTED_CELL = /[",\r\n]/;
const FORMULA_START = /^[=+\-@\t\r]/;
const quote = (v: string): string => (QUOTED_CELL.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
// Labels are the page's data, often its users' data, and the file is opened by someone else's spreadsheet.
// Anything Number() reads as finite is a plain number literal, which no spreadsheet runs.
const inert = (v: string): string => quote(FORMULA_START.test(v) && !Number.isFinite(Number(v)) ? "'" + v : v);
const BATCH_SIZE = 500;

/** Every row as CSV (RFC 4180, CRLF line ends), header first; numbers are exact, never display text. */
export function toCsv(target: ExportTarget, options: CsvOptions = {}): string {
  const cell = options.formulas === 'keep' ? quote : inert;
  const inner = resolve(target);
  const first = inner.table(0, BATCH_SIZE, rawNumber);
  // The driver may cap the page size; trust the size it reports and require it to stay stable.
  const { total, pageSize, columns } = first;
  // Reuse the escaped fields and keep row scratch bounded independently of the driver's page size.
  const fields: string[] = [];
  const line = (row: readonly string[]): string => {
    const width = row.length;
    for (let i = 0; i < width; i++) fields[i] = cell(row[i] ?? '');
    fields.length = width;
    return fields.join(',');
  };
  const lines = [line(columns)];
  let used = 1;
  let csv = '';
  const flush = (): void => {
    csv += lines.join('\r\n') + '\r\n';
    used = 0;
  };
  let seen = 0;
  for (let page = 0, view = first; seen < total; view = inner.table(++page, pageSize, rawNumber)) {
    if (view.page !== page || view.total !== total || view.pageSize !== pageSize || !view.rows.length) throw new Error('axylo/export: unstable table pages');
    for (const row of view.rows) {
      lines[used++] = line(row);
      if (used === BATCH_SIZE) flush();
    }
    seen += view.rows.length;
  }
  if (seen !== total) throw new Error('axylo/export: table row count mismatch');
  if (used) {
    lines.length = used;
    flush();
  }
  return csv;
}

/** Standalone SVG markup with resolved paint. */
export function toSvgString(target: ExportTarget, options: SvgOptions = {}): string {
  const { svg } = resolve(target);
  const doc = svg.ownerDocument;
  const view = doc.defaultView as (Window & typeof globalThis) | null;
  const page = (doc.URL ?? '').split('#')[0] ?? '';
  // Hover emphasis is a transient look: lift it while paint is read so dimmed series export at full strength.
  // Legend visibility is a display attribute, not emphasis, so hidden series stay hidden in the file.
  const emphasised: [Element, string][] = [];
  for (let e: Element | null = svg; e; e = e.parentElement) {
    const v = e.getAttribute('data-axylo-emphasis');
    if (v != null) emphasised.push([e, v]);
  }
  for (const e of Array.from(svg.querySelectorAll('[data-axylo-emphasis]'))) emphasised.push([e, e.getAttribute('data-axylo-emphasis')!]);
  for (const [e] of emphasised) e.removeAttribute('data-axylo-emphasis');
  try {
    return bake(svg, view, page, options.background);
  } finally {
    for (const [e, v] of emphasised) e.setAttribute('data-axylo-emphasis', v);
  }
}

/**
 * The stage's CSS box, or the size it was last drawn at when it has no layout. A chart in a hidden tab or a
 * collapsed panel measures 0 x 0, which would export a 1 px image; a stage that kept its last paint still
 * states the drawn size in its viewBox. One that redrew empty has none, and keeps the 1 px floor.
 */
function sizeOf(svg: SVGSVGElement): [number, number] {
  const box = svg.getBoundingClientRect();
  if (box.width && box.height) return [box.width, box.height];
  const drawn = (svg.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const w = drawn[2]!, h = drawn[3]!;
  return w > 0 && h > 0 ? [w, h] : [box.width, box.height];
}

/**
 * The colour the chart's surface token resolves to on the stage. The token chain ends in `light-dark()`, which
 * only an element in the document resolves, so a probe borrows the stage for one style read. `background-color`
 * does not inherit: a token that is unset or not a colour computes to transparent instead of to the text colour.
 */
function surfaceOf(svg: SVGSVGElement, view: Window & typeof globalThis): string {
  const probe = svg.ownerDocument.createElementNS(SVG_NS, 'g');
  probe.setAttribute('style', 'background-color:var(--axylo-background,var(--axylo-backdrop,var(--axylo-default-background)))');
  svg.append(probe);
  try {
    return view.getComputedStyle(probe).getPropertyValue('background-color');
  } finally {
    probe.remove();
  }
}

/**
 * Renames every id in the clone and repoints the references to it: `url(#id)` in any attribute, `href`, and
 * the ARIA id lists. A reference to an id the clone does not hold is left as written.
 *
 * The new ids name the session, the chart and the content of this export. Files from two tabs, from two charts,
 * or from one chart before and after an update therefore share no id, and can be inlined into one page without
 * one chart taking the other's clip rect or gradient. Exporting an unchanged chart again gives the same bytes.
 */
function scopeIds(svg: Element, copy: Element): void {
  const all = [copy, ...Array.from(copy.querySelectorAll('*'))];
  const ids = new Set<string>();
  let hash = 0;
  const mix = (text: string): void => {
    for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
  };
  for (const e of all) {
    for (const { name, value } of Array.from(e.attributes ?? [])) {
      mix(name + '=' + value);
      if (name === 'id') ids.add(value);
    }
  }
  if (!ids.size) return;
  mix(copy.textContent ?? '');
  charts ??= new WeakMap();
  let chart = charts.get(svg);
  if (!chart) charts.set(svg, (chart = ++mounted));
  const prefix = `ax-e-${(session ??= Math.random().toString(36).slice(2, 10))}-${chart}-${(hash >>> 0).toString(36)}-`;
  const names = new Map(Array.from(ids, (id, i) => [id, prefix + i]));
  const local = (id: string): string => names.get(id) ?? id;
  for (const e of all) {
    for (const { name, value } of Array.from(e.attributes)) {
      const next = name === 'id' ? local(value)
        : /^(xlink:)?href$/.test(name) ? (value[0] === '#' ? '#' + local(value.slice(1)) : value)
        : /^aria-.+edby$/.test(name) ? value.split(/\s+/).map(local).join(' ')
        : value.replace(/url\((["']?)#([^)"']+)\1\)/g, (ref, _q: string, id: string) => (names.has(id) ? `url(#${names.get(id)})` : ref));
      if (next !== value) e.setAttribute(name, next);
    }
  }
}

function bake(svg: SVGSVGElement, view: (Window & typeof globalThis) | null, page: string, background?: string): string {
  // Read before cloning, so the probe is never part of the copy.
  const surface = (background ?? (view ? surfaceOf(svg, view) : '')).trim();
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const from = [svg, ...Array.from(svg.querySelectorAll('*'))];
  const to = [copy, ...Array.from(copy.querySelectorAll('*'))];
  const names = [...PAINT, ...Object.keys(QUIET)];
  for (let i = 0; i < from.length; i++) {
    const out = to[i]!;
    if (out.getAttribute('data-axylo-transient') != null || out.getAttribute('class')?.split(/\s+/).includes('axylo-transient-svg')) {
      out.remove();
      continue;
    }
    const style = view?.getComputedStyle(from[i]!);
    if (!style) continue;
    const above = i ? view!.getComputedStyle(from[i]!.parentNode as Element) : null;
    for (const name of names) {
      let value = style.getPropertyValue(name).trim();
      if (!value || value.includes('var(')) continue;
      const quiet = QUIET[name];
      if (quiet && value === ((name !== 'unicode-bidi' && above?.getPropertyValue(name).trim()) || quiet)) continue;
      // Computed url() is absolutised against the page; a standalone file needs the local fragment, but only for
      // references into this document. External references and fragment-only values stay as they are.
      value = value.replace(/url\((["']?)([^#)"']*)(#[^)"']+)\1\)/g, (all, _q: string, base: string, hash: string) =>
        !base || base === page ? `url(${hash})` : all);
      out.setAttribute(name, value);
      // Inline style outranks presentation attributes, so a baked value must not be shadowed by an inline var().
      (out as SVGElement).style?.removeProperty(name);
    }
    if ((out as SVGElement).style?.length === 0) out.removeAttribute('style');
    out.removeAttribute('class');
    out.removeAttribute('data-axylo-emphasized');
    out.removeAttribute('tabindex');
  }
  scopeIds(svg, copy);
  if (!NO_BACKDROP.test(surface)) {
    const rect = svg.ownerDocument.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('width', '100%');
    rect.setAttribute('height', '100%');
    rect.setAttribute('fill', surface);
    // After the leading metadata (a first-child <title> names the image) and before everything painted.
    let first = copy.firstElementChild;
    while (first && /^(title|desc|defs)$/.test(first.localName)) first = first.nextElementSibling;
    copy.insertBefore(rect, first);
  }
  const [width, height] = sizeOf(svg);
  copy.setAttribute('xmlns', SVG_NS);
  if (width && !copy.getAttribute('width')) copy.setAttribute('width', String(width));
  if (height && !copy.getAttribute('height')) copy.setAttribute('height', String(height));
  const Serializer = view?.XMLSerializer ?? XMLSerializer;
  // The serializer writes text as it is in the DOM, and XML has no spelling for a C0 control (other than tab and
  // the line ends), U+FFFE or U+FFFF. One in a label pasted from a spreadsheet makes the file ill-formed: it
  // opens nowhere and the PNG never loads. A soft line break (vertical tab, form feed) keeps the words apart.
  return new Serializer().serializeToString(copy).replace(/[\0-\x08\v\f\x0E-\x1F\uFFFE\uFFFF]/g, (c) => (c === '\v' || c === '\f' ? ' ' : ''));
}

export function exportSvg(target: ExportTarget, options?: SvgOptions): Blob {
  return new Blob([toSvgString(target, options)], { type: 'image/svg+xml' });
}

/** Rasterizes the standalone SVG; the object URL and image are released whether or not it succeeds. */
export async function exportPng(target: ExportTarget, options: PngOptions = {}): Promise<Blob> {
  const { svg } = resolve(target);
  const doc = svg.ownerDocument;
  // Infinity would size the canvas to `Infinity`, which a browser reads as 0 and then fails with a vague encode error.
  const scale = Number.isFinite(options.scale) && options.scale! > 0 ? options.scale! : 2;
  const [w, h] = sizeOf(svg);
  const width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale));
  // The source document's own constructors, so a chart in another frame exports through that frame.
  const view = doc.defaultView as (Window & typeof globalThis) | null;
  const urls = view?.URL ?? URL;
  // The PNG's own `background` is the only fill under it: its documented default stays transparent.
  const url = urls.createObjectURL(exportSvg(target, { background: 'none' }));
  let image: HTMLImageElement | undefined;
  try {
    image = new (view?.Image ?? Image)();
    const img = image;
    await new Promise<void>((done, fail) => {
      img.onload = () => done();
      img.onerror = () => fail(new Error('axylo/export: image failed to load'));
      img.src = url;
    });
    const canvas = doc.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('axylo/export: no 2d context');
    if (options.background) { context.fillStyle = options.background; context.fillRect(0, 0, width, height); }
    context.drawImage(img, 0, 0, width, height);
    return await new Promise<Blob>((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('axylo/export: encoding failed' + (__DEV__ ? ` (canvas ${width} x ${height} px; a browser returns nothing for a canvas past its size limit, so lower \`scale\`)` : '')))), 'image/png'));
  } finally {
    // Revoked on every path, including a constructor or decoder that throws.
    if (image) { image.onload = image.onerror = null; image.src = ''; }
    urls.revokeObjectURL(url);
  }
}
