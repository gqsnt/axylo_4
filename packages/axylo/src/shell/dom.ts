import type { Diagnostic } from "./contracts.js";

// The frame-1 skeleton: exactly five shell elements, so screen readers get the summary and live region before any paint.
const SVG = 'http://www.w3.org/2000/svg';
const SENTINEL = 'axylo-shell-sentinel';
const SSR = 'data-axylo-ssr';
let counter = 0;
// A module counter instead of getElementById scans: ids only need to be unique within the page.
const nextId = (): string => `axylo-s-${++counter}`;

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

export function createSkeleton(doc: Document, label: string, summaryText: string, focusable = true): Skeleton {
  const html = <K extends keyof HTMLElementTagNameMap>(tag: K, classes: string) => {
    const node = doc.createElement(tag);
    node.className = classes;
    return node;
  };
  const hidden = 'axylo-sr axylo-visually-hidden';
  const figure = html('figure', 'axylo axylo-figure');
  const summary = html('p', hidden);
  const stage = html('div', 'axylo-stage');
  const svg = doc.createElementNS(SVG, 'svg');
  const live = html('div', hidden);
  summary.id = nextId();
  summary.textContent = summaryText;
  const attributes = (node: Element, attrs: Record<string, string>) => {
    for (const name in attrs) node.setAttribute(name, attrs[name]!);
  };
  attributes(figure, { role: 'figure', 'aria-label': label, 'aria-describedby': summary.id });
  attributes(svg, { class: 'axylo-svg', 'aria-label': focusable ? label || 'Interactive chart' : label,
    role: focusable ? 'application' : 'img' });
  if (focusable) attributes(svg, { tabindex: '0', 'aria-roledescription': 'chart' });
  attributes(live, { 'aria-live': 'polite', 'aria-atomic': 'true' });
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
