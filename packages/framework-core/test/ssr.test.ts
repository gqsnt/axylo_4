import { lineDriver } from "axylo/charts/line";
import { expect, test } from "vitest";
import { createSkeleton } from "../../axylo/src/shell/dom.js";
import { renderToString } from "../../ssr/src/index.js";
import { VirtualDocument } from "../../ssr/src/vdom.js";
import { hasSsrFrame, mountOrHydrate } from "../src/ssr.js";

class ClientDocument extends VirtualDocument {
  constructor() {
    super();
    Object.assign(this.defaultView, {
      getComputedStyle: () => ({ getPropertyValue: () => "" }),
    });
  }

  override createElementNS(namespace: string | null, tag: string) {
    return Object.assign(super.createElementNS(namespace, tag), {
      addEventListener() {},
      removeEventListener() {},
    });
  }
}

const mountOptions = {
  options: { data: { x: [1, 2, 3], series: [{ name: "A", values: [4, 7, 5] }] } },
  size: { width: 640, height: 360 },
};

test("detects the SSR marker only on direct children, even with an empty value", () => {
  const doc = new VirtualDocument();
  const host = doc.createElement("div");
  const wrapper = host.appendChild(doc.createElement("div"));
  const figure = wrapper.appendChild(doc.createElement("figure"));
  host.setAttribute("data-axylo-ssr", "");
  figure.setAttribute("data-axylo-ssr", "");

  expect(hasSsrFrame(host)).toBe(false);
  host.append(figure);
  expect(hasSsrFrame(host)).toBe(true);
});

test("mounts and renders a new line chart into an empty container", async () => {
  const host = new ClientDocument().createElement("div");
  const chart = mountOrHydrate(host as unknown as HTMLElement, lineDriver, mountOptions);
  try {
    await chart.ready;
    expect(host.children).toHaveLength(1);
    const figure = host.firstElementChild;
    expect(figure?.localName).toBe("figure");
    const svg = figure?.children[1]?.firstElementChild;
    expect(svg?.getAttribute("viewBox")).toBe("0 0 640 360");
    expect(svg?.children.length).toBeGreaterThan(0);
    expect(hasSsrFrame(host)).toBe(false);
  } finally {
    chart.destroy();
  }
});

test.each([undefined, false])("handles a compatible frame with hydrate=%s", async (hydrate) => {
  const doc = new ClientDocument();
  const host = doc.createElement("div");
  const { width, height } = mountOptions.size;
  const { summary } = renderToString(lineDriver, mountOptions.options, mountOptions.size);
  const { figure, svg } = createSkeleton(doc as unknown as Document, lineDriver.kind, summary);
  figure.setAttribute("data-axylo-ssr", "1");
  figure.setAttribute("data-axylo-driver", "line 1 en");
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  (host as unknown as HTMLElement).append(figure);

  const chart = mountOrHydrate(host as unknown as HTMLElement, lineDriver, mountOptions, hydrate);
  try {
    await chart.ready;
    expect(host.children).toHaveLength(1);
    expect(hasSsrFrame(host)).toBe(false);
    if (hydrate === false) {
      expect(figure.parentNode).toBeNull();
      expect(host.firstElementChild?.children[1]?.firstElementChild?.children.length).toBeGreaterThan(0);
    } else {
      expect(host.firstElementChild).toBe(figure);
      expect(host.firstElementChild?.children[1]?.firstElementChild).toBe(svg);
      expect(svg.children.length).toBeGreaterThan(0);
    }
  } finally {
    chart.destroy();
  }
});
