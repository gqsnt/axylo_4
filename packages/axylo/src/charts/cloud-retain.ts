import { clearSvg } from "./basic-core.js";

export function retainCircles(
  group: Element,
  styles: readonly Record<string, string>[],
  staleOpacity?: string,
) {
  const { children, ownerDocument: doc } = group,
    first = children[0];
  if (first && (first.localName ?? first.tagName) !== "circle") clearSvg(group);
  const existing = children.length,
    templates: Element[] = [];
  let used = 0,
    target: Element | DocumentFragment = group;

  return {
    add(series: number, rank: number, x: number, y: number, r: number): void {
      const old = used < existing ? children[used] : undefined;
      let circle = old ?? templates[series];
      if (old || !circle) {
        circle ??= doc.createElementNS("http://www.w3.org/2000/svg", "circle");
        const style = styles[series]!;
        for (const name in style) {
          const value = style[name]!;
          if (old?.getAttribute(name) === value) continue;
          // A recycled circle can move to a series with no matching legend item.
          if (old && name === "data-series") old.removeAttribute("display");
          circle.setAttribute(name, value);
        }
        if (old) {
          if (staleOpacity && old.getAttribute(staleOpacity) != null)
            old.removeAttribute(staleOpacity);
        } else {
          circle.setAttribute("class", "axylo-point");
          if (typeof circle.cloneNode === "function") templates[series] = circle;
        }
      }

      // Geometry and reading rank belong to each clone, leaving the series template detached.
      if (circle === templates[series]) circle = circle.cloneNode(false) as Element;
      circleAttribute(circle, old, "cx", String(x));
      circleAttribute(circle, old, "cy", String(y));
      circleAttribute(circle, old, "r", String(r));
      circleAttribute(circle, old, "data-index", String(rank));
      if (!old) {
        if (used === existing && typeof doc.createDocumentFragment === "function") {
          target = doc.createDocumentFragment();
        }
        target.appendChild(circle);
      }
      used++;
    },
    finish(): void {
      if (target !== group) group.appendChild(target);
      for (let i = existing; i > used;) children[--i]!.remove();
    },
  };
}

function circleAttribute(
  circle: Element,
  old: Element | undefined,
  name: string,
  value: string,
): void {
  if (old?.getAttribute(name) !== value) circle.setAttribute(name, value);
}
