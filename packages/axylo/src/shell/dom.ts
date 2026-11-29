// The frame-1 skeleton: exactly five shell elements, so screen readers get the summary and live region before any paint.
const SVG = 'http://www.w3.org/2000/svg';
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

export function createSkeleton(doc: Document, label: string, summaryText: string): Skeleton {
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
  svg.setAttribute('tabindex', '0');
  svg.setAttribute('role', 'application');
  svg.setAttribute('aria-roledescription', 'chart');
  // The shipped .axylo .axylo-svg rule disables pointer events for the legacy overlay; the shell has none,
  // so the svg takes them back. CSSOM writes are CSP-safe where a style attribute is not.
  if (svg.style) svg.style.pointerEvents = 'auto';
  const live = doc.createElement('div');
  live.className = 'axylo-sr axylo-visually-hidden';
  live.setAttribute('aria-live', 'polite');
  live.setAttribute('aria-atomic', 'true');
  stage.append(svg);
  figure.append(summary, stage, live);
  return { figure, summary, stage, svg, live };
}
