import type { Diagnostic, DiagnosticSink, Prepared } from "./contracts.js";

// The frame-1 skeleton: exactly five shell elements, so screen readers get the summary and live region before any paint.
export const SVG_NS = 'http://www.w3.org/2000/svg';
const SENTINEL = 'axylo-shell-sentinel';
const SSR = 'data-axylo-ssr';
// A module counter keeps summary ids unique without scanning the document.
let counter = 0;
export const hiddenClass = 'axylo-sr axylo-visually-hidden';

/** Reuse the leaf text node when its value changes. */
export function setText(node: Element, text: string) {
  const child = node.firstChild as Text | null;
  if (child?.nodeType === 3 && !child.nextSibling) {
    if (child.data !== text) child.data = text;
  } else if (node.textContent !== text) node.textContent = text;
}

export function htmlEl<K extends keyof HTMLElementTagNameMap>(
  doc: Document, tag: K, cls: string, text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  node.className = cls;
  if (text) node.textContent = text;
  return node;
}

/** New elements have no attributes to compare. */
export function initialAttrs<T extends Element>(
  node: T,
  attrs: Record<string, string | number | null>,
): T {
  return setAttrs(node, attrs, true);
}

export function trimChildren(parent: Element, count: number): void {
  for (let i = parent.children.length; i > count; ) parent.children[--i]!.remove();
}

/** Skip comparisons only when the caller has just created the node. */
export function setAttrs<T extends Element>(
  node: T,
  attrs?: Record<string, string | number | null>,
  fresh?: boolean,
): T {
  for (const key in attrs) setAttr(node, key, attrs[key]!, fresh);
  return node;
}

/** Retain both the element and its leaf text across cartesian and polar redraws. */
export function updateSvg<T extends Element>(
  node: T,
  attrs?: Record<string, string | number | null>,
  text?: string,
): T {
  setAttrs(node, attrs);
  if (text !== undefined) setText(node, text);
  return node;
}

export function svgNode<K extends keyof SVGElementTagNameMap>(
  doc: Document,
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  return initialAttrs(doc.createElementNS(SVG_NS, tag), attrs);
}

export function setAttr(
  el: Element,
  name: string,
  raw: string | number | null,
  fresh?: boolean,
): void {
  const value = raw === null ? null : "" + raw;
  if ((fresh ? null : el.getAttribute(name)) === value) return;
  if (value === null) el.removeAttribute(name);
  else el.setAttribute(name, value);
}

export interface Skeleton {
  readonly figure: HTMLElement;
  readonly summary: HTMLParagraphElement;
  readonly stage: HTMLDivElement;
  readonly svg: SVGSVGElement;
  readonly live: HTMLDivElement;
}

export const isSsrChild = (child: Element): boolean => child.getAttribute?.(SSR) != null;

/**
 * The page language as a tag Intl accepts. `lang` is author text, not a checked tag: `en_US`, a stray space or
 * an empty value would make every Intl constructor throw and take the chart's first frame with it.
 */
export function pageLocale(doc: Document): string {
  try {
    return Intl.getCanonicalLocales(doc.documentElement.lang.trim().replace("_", "-"))[0]!;
  } catch {
    return "en";
  }
}

/**
 * Why options were refused, appended to the thrown error in development builds. A first mount has no listener
 * yet, so without a `sink` the diagnostic that names the field would otherwise be unreachable.
 */
export function rejectionDetail(diagnostics: readonly Diagnostic[] | undefined): string {
  const errors = (diagnostics ?? []).filter((d) => d.severity === "error");
  return errors.length
    ? ": " +
        errors
          .slice(0, 3)
          .map(
            (d) =>
              d.code +
              (d.field ? ` ${d.field}${d.index === undefined ? "" : `[${d.index}]`}` : "") +
              (d.message ? ` (${d.message})` : ""),
          )
          .join("; ")
    : "";
}

/** What was received, by type only: keys, lengths and kinds, never a value (data may be private). */
function shapeOf(value: unknown, depth: number): string {
  try {
    if (value === null || typeof value !== "object") return value === null ? "null" : typeof value;
    const length = (value as { length?: unknown }).length;
    if (Array.isArray(value) || ArrayBuffer.isView(value)) return `${value.constructor.name}(${length})`;
    if (!depth) return "{…}";
    const keys = Object.keys(value);
    const shown = keys.slice(0, 8).map((k) => `${k}: ${shapeOf((value as Record<string, unknown>)[k], depth - 1)}`);
    return `{ ${shown.join(", ")}${keys.length > 8 ? ", …" : ""} }`;
  } catch {
    // A getter that throws must not replace the error being explained.
    return "?";
  }
}

/**
 * Development builds only (callers gate on `__DEV__`, so production carries none of this). Spec 3.5 AX199: a
 * driver that throws on options it cannot even read (a null column, rows where columns were expected) used to
 * surface as a bare TypeError naming a property deep inside the driver, with the sink told nothing. Here the
 * sink hears AX199 with the shape that was received, and the caller gets the same named rejection as for any
 * refused options. It still throws, on mount and on update alike, so control flow matches production, where
 * the driver's own error propagates; the original error rides along as `cause` with its stack.
 */
export function prepareNamed<Options, State>(
  driver: { readonly prepare: (options: Options, sink: DiagnosticSink, previous?: State) => Prepared<State> },
  options: Options,
  sink: DiagnosticSink,
  previous?: State,
): Prepared<State> {
  try {
    return driver.prepare(options, sink, previous);
  } catch (error) {
    const diagnostic: Diagnostic = {
      code: "AX199",
      severity: "error",
      field: "options",
      message: `${String(error)}; received ${shapeOf(options, 2)}`,
    };
    sink.report(diagnostic);
    throw new Error("axylo/shell: options rejected" + rejectionDetail([diagnostic]), { cause: error });
  }
}

export function createSkeleton(doc: Document, label: string, summaryText: string, focusable = true): Skeleton {
  const figure = htmlEl(doc, 'figure', 'axylo axylo-figure');
  const summary = htmlEl(doc, 'p', hiddenClass, summaryText);
  const stage = htmlEl(doc, 'div', 'axylo-stage');
  const live = htmlEl(doc, 'div', hiddenClass);
  summary.id = `axylo-s-${++counter}`;
  initialAttrs(figure, { role: 'figure', 'aria-label': label, 'aria-describedby': summary.id });
  const svg = svgNode(doc, 'svg', { class: 'axylo-svg', 'aria-label': focusable ? label || 'Interactive chart' : label,
    role: focusable ? 'application' : 'img' });
  if (focusable) initialAttrs(svg, { tabindex: '0', 'aria-roledescription': 'chart' });
  initialAttrs(live, { 'aria-live': 'polite', 'aria-atomic': 'true' });
  stage.append(svg);
  figure.append(summary, stage, live);
  return { figure, summary, stage, svg, live };
}

export function attachDetachSentinel(doc: Document, figure: HTMLElement, onDetach: () => void): (() => boolean) | undefined {
  const view = doc.defaultView;
  const elements = view?.customElements;
  if (!elements) return;

  // A different bundled copy can register the element, so the callback key must be shared.
  const hook = Symbol.for(SENTINEL);
  try {
    if (!elements.get(SENTINEL)) {
      elements.define(SENTINEL, class extends (view as Window & typeof globalThis).HTMLElement {
        declare [hook]?: () => void;
        disconnectedCallback(): void {
          if (!this[hook]) return;
          // An ordinary reparent can reconnect in the same task. Teardown can also clear the hook.
          queueMicrotask(() => { if (!this.isConnected) this[hook]?.(); });
        }
        connectedMoveCallback(): void {}
      });
    }
  } catch { return; }

  const sentinel = doc.createElement(SENTINEL) as HTMLElement & { [hook]?: () => void };
  sentinel.hidden = true;
  sentinel[hook] = onDetach;
  figure.append(sentinel);
  return () => {
    return !!sentinel[hook] && delete sentinel[hook];
  };
}

// The fatal note left in a host whose options were refused; the next mount there removes it.
const fatal = new WeakMap<object, Element>();
/**
 * Shows (or, with `on` false, clears) a visible note where a chart could not be drawn, so the reader sees a
 * reason instead of an empty box. Never throws: the mount's own error is the one the caller must get.
 */
export function showFatal(element: HTMLElement, on: boolean): void {
  try {
    fatal.get(element)?.remove();
    fatal.delete(element);
    if (!on) return;
    const note = element.ownerDocument.createElement('p');
    note.className = 'axylo axylo-note axylo-message';
    note.setAttribute('role', 'alert');
    note.textContent = 'This chart could not be drawn.';
    element.append(note);
    fatal.set(element, note);
  } catch { /* a host that cannot take the note still gets the throw */ }
}
