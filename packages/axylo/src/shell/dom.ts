// The frame-1 skeleton: exactly five shell elements, so screen readers get the summary and live region before any paint.
const SVG = 'http://www.w3.org/2000/svg';
const SENTINEL = 'axylo-shell-sentinel';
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

export function createSkeleton(doc: Document, label: string, summaryText: string, focusable = true): Skeleton {
  const figure = doc.createElement('figure');
  const summaryId = nextId();
  // .axylo scopes the shipped stylesheet, including the table bounds under .axylo-stage.
  figure.className = 'axylo axylo-figure';
  figure.setAttribute('role', 'figure');
  figure.setAttribute('aria-label', label);
  figure.setAttribute('aria-describedby', summaryId);
  const summary = doc.createElement('p');
  summary.className = 'axylo-sr axylo-visually-hidden';
  summary.id = summaryId;
  summary.textContent = summaryText;
  const stage = doc.createElement('div');
  stage.className = 'axylo-stage';
  const svg = doc.createElementNS(SVG, 'svg') as SVGSVGElement;
  svg.setAttribute('class', 'axylo-svg');
  if (focusable) {
    svg.setAttribute('tabindex', '0');
    svg.setAttribute('role', 'application');
    svg.setAttribute('aria-roledescription', 'chart');
  } else {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', label);
  }
  const live = doc.createElement('div');
  live.className = 'axylo-sr axylo-visually-hidden';
  live.setAttribute('aria-live', 'polite');
  live.setAttribute('aria-atomic', 'true');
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
      const Base = (view as Window & typeof globalThis).HTMLElement;
      elements.define(SENTINEL, class extends Base {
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
    if (!sentinel[hook]) return false;
    delete sentinel[hook];
    return true;
  };
}
