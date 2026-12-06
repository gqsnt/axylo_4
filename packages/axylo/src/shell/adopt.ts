import type { ChartDriver } from "./contracts.js";
import type { Skeleton } from "./dom.js";
import type { TableDriver } from "./runtime.js";

function polarNodes(svg: SVGSVGElement, count: number) {
  const nodes = new Map<number, SVGElement>();
  for (const child of svg.children) {
    const cls = child.getAttribute("class");
    const series = child.getAttribute("data-series");
    const key =
      series === null
        ? cls === "axylo-value"
          ? -6
          : cls === "axylo-tick"
            ? -7
            : -5
        : (Number(series) === count ? -4 : Number(series) * 4) +
          (cls === "axylo-leader"
            ? 3
            : child.localName === "rect"
              ? 2
              : child.localName === "text"
                ? 1
                : 0);
    nodes.set(key, child as SVGElement);
  }
  return nodes;
}

// Parallel arrays keep positional metadata without allocating a record for each SVG mark.
export type CursorSlots = [nodes: Element[], keys: (readonly string[])[], textFlags: boolean[]];
export interface CursorSeed {
  readonly slots: WeakMap<Element, CursorSlots>;
  readonly series?: boolean;
  readonly layer?: string;
}
function seedCursor(
  parent: Element,
  cursors: WeakMap<Element, CursorSlots>,
  start: number,
  end: number,
): void {
  const nodes: Element[] = [],
    keys: (readonly string[])[] = [],
    textFlags: boolean[] = [];
  let previous: readonly string[] = [];
  for (let i = start; i < end; i++) {
    const child = parent.children[i]!,
      names = child.getAttributeNames(),
      count = child.children.length;
    let j = 0;
    while (j < names.length && names[j] === previous[j]) j++;
    if (j !== names.length || j !== previous.length) previous = names;
    nodes.push(child);
    keys.push(previous);
    textFlags.push(!count && !!child.textContent);
    if (count) seedCursor(child, cursors, 0, count);
  }
  cursors.set(parent, [nodes, keys, textFlags]);
}

function seedSeries(
  svg: SVGSVGElement,
  seed: (parent: Element, offset: number, nodes: Map<number, SVGElement>) => void,
) {
  const group = svg.children[4];
  if (!group) return;
  const nodes = new Map<number, SVGElement>();
  const gradients = new Map<string, number>();
  for (const child of group.children) {
    const series = child.getAttribute("data-series");
    nodes.set(series === null ? -1 : Number(series), child as SVGElement);
    const fill = child.firstElementChild?.getAttribute("fill");
    if (fill?.startsWith("url(#")) gradients.set(fill.slice(5, -1), Number(series));
  }
  seed(group, 0, nodes);
  const defs = svg.children[0];
  if (defs && gradients.size) {
    const stops = new Map<number, SVGElement>();
    for (const child of defs.children) {
      const key = gradients.get(child.id);
      if (key !== undefined) stops.set(key, child as SVGElement);
    }
    seed(defs, 1, stops);
  }
}

function graphTexts(svg: SVGSVGElement) {
  return Array.from(svg.children).filter((node) => node.localName === "text") as SVGTextElement[];
}

export interface KeyedMarks {
  child(key: number, tag: string, attrs: Record<string, string | number | null>, text?: string): unknown;
  finish(revision?: object, start?: (parent: Element, previous: Map<number, SVGElement>) => number): void;
}

/** The first client pass assigns semantic keys to the parsed marks it can reuse. */
function seedKeyed(
  svg: SVGSVGElement,
  retain: (parent: Element, offset: number, nodes: Map<number, SVGElement>) => KeyedMarks,
  parent: Element | undefined = svg.children[4],
) {
  if (!parent) return;
  const parsed = Array.from(parent.children).values();
  const nodes = new Map<number, SVGElement>();
  const marks = retain(parent, 0, nodes);
  // Decorate just the adoption pass. Subsequent frames use the same retained map directly.
  const { child, finish } = marks;
  marks.child = (key, tag, attrs, text) => {
    const node = parsed.next().value;
    const names = node?.getAttributeNames();
    const expected = Object.keys(attrs).filter((key) => attrs[key] != null);
    if (
      node?.localName === tag &&
      node.namespaceURI === svg.namespaceURI &&
      names?.length === expected.length &&
      names.every((name, i) => name === expected[i]) &&
      (text === undefined ? !node.firstChild && !node.textContent : !node.children.length)
    )
      nodes.set(key, node as SVGElement);
    else node?.remove();
    return child(key, tag, attrs, text);
  };
  marks.finish = (...args) => {
    for (const node of parsed) node.remove();
    marks.child = child;
    marks.finish = finish;
    finish(...args);
  };
}

export interface SsrSeeds {
  series: typeof seedSeries;
  keyed: typeof seedKeyed;
  graphTexts: typeof graphTexts;
  cursor: typeof seedCursor;
  polar: typeof polarNodes;
}

/** @internal Used by @axylo/ssr/client. Client-only chart entries can shake out the adoption lifecycle. */
export function adoptServerFrame<O, S, P, D>(
  chart: ChartDriver<O, S, P, D>,
  state: S,
  label: string,
  text: string,
  focusable: boolean | undefined,
  frame: Skeleton,
) {
  const adopt = (chart as TableDriver<O, S, P, D>).adoptSvg;
  if (!adopt) return;
  const { figure, stage, summary, svg, live } = frame;
  const table = figure.children[2]?.localName === "table" ? figure.children[2] : null;
  const doc = figure.ownerDocument;
  if (
    focusable === false ||
    figure.localName !== "figure" ||
    figure.getAttribute("data-axylo-ssr") !== "1" ||
    figure.getAttribute("data-axylo-driver") !==
      `${chart.kind} ${doc.defaultView?.devicePixelRatio || 1} ${doc.documentElement.lang || "en"}` ||
    figure.getAttribute("aria-label") !== label ||
    summary?.localName !== "p" ||
    summary.textContent !== text ||
    !summary.id ||
    figure.getAttribute("aria-describedby") !== summary.id ||
    stage?.className !== "axylo-stage" ||
    stage.children.length !== 1 ||
    (figure.children.length === 4 && !table) ||
    figure.lastElementChild !== live ||
    live?.getAttribute("aria-live") !== "polite" ||
    svg?.localName !== "svg" ||
    svg.namespaceURI !== "http://www.w3.org/2000/svg" ||
    svg.getAttribute("class") !== "axylo-svg" ||
    svg.getAttribute("role") !== "application" ||
    svg.getAttribute("tabindex") !== "0" ||
    !svg.hasAttribute("aria-label")
  )
    return;
  const width = svg.getAttribute("width")!,
    height = svg.getAttribute("height")!;
  if (typeof adopt === "function") {
    adopt(svg, state, {
      polar: polarNodes,
      cursor: seedCursor,
      series: seedSeries,
      keyed: seedKeyed,
      graphTexts,
    });
  } else if (adopt !== true) {
    const parent = adopt.layer ? svg.firstElementChild : adopt.series ? svg.children[4] : svg;
    if (parent && (!adopt.layer || parent.getAttribute("class") === adopt.layer))
      seedCursor(parent, adopt.slots, 0, parent.children.length);
  }
  figure.removeAttribute("data-axylo-ssr");
  // Intrinsic sizing belongs to the standalone SSR graphic. A live driver sets dimensions when it needs them.
  svg.removeAttribute("width");
  svg.removeAttribute("height");
  return {
    ...frame,
    settle(ready: boolean) {
      if (ready) {
        table?.remove();
        figure.removeAttribute("data-axylo-driver");
        return;
      }
      for (const child of [...figure.children])
        if (child !== summary && child !== stage && child !== table && child !== live)
          child.remove();
      svg.setAttribute("width", width);
      svg.setAttribute("height", height);
      figure.setAttribute("data-axylo-ssr", "1");
    },
  };
}
