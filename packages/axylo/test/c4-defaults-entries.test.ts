import { expect, expectTypeOf, it } from "vitest";
import { compact, line, tooltip, type LineOptions } from "../src/index.js";
import { line as leanLine } from "../src/charts/line.js";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom.js";

const options: LineOptions = {
  label: "Observations",
  data: { x: [0, 10, 20], series: [{ name: "Series", values: [2, 5, 8] }] },
  yDomain: [0, 10],
};

class ChartElement extends FakeElement {
  override get id(): string {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get className(): string {
    return this.getAttribute("class") ?? "";
  }
  set className(value: string) {
    this.setAttribute("class", value);
  }
  get localName(): string {
    return this.tagName.toLowerCase();
  }
  get parentElement(): FakeElement | null {
    return this.parentNode;
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
  override get clientWidth(): number {
    return 640;
  }
  override get clientHeight(): number {
    return 300;
  }
}

class ChartDocument extends FakeDocument {
  override createElement(tag: string): ChartElement {
    return new ChartElement(this, tag);
  }
  override createElementNS(ns: string, tag: string): ChartElement {
    return new ChartElement(this, tag, ns);
  }
}

function chartTarget() {
  const doc = new ChartDocument();
  const host = doc.createElement("div");
  doc.body.append(host);
  return { host, target: host as unknown as HTMLElement };
}

function byClass(host: FakeElement, name: string) {
  return host.find((element) => element.getAttribute("class") === name);
}

function hoverMiddle(host: FakeElement) {
  const svg = byClass(host, "axylo-svg");
  expect(svg).not.toBeNull();
  // The plot spans 48 to 628, so x = 10 in the fixture's [0, 20] domain sits at 338.
  const pointer = { clientX: 338, clientY: 140, pointerType: "mouse" };
  svg!.dispatch("pointerenter", pointer);
  svg!.dispatch("pointermove", pointer);
}

it("a two-argument root line reads the hovered datum and draws a guide", async () => {
  const { target, host } = chartTarget();
  const chart = line(target, options);
  try {
    await chart.ready;
    hoverMiddle(host);
    expect(byClass(host, "axylo-tooltip")?.textContent).toBe("Series, 10: 5");
    expect(byClass(host, "axylo-crosshair")?.getAttribute("x1")).toBe("338");
  } finally {
    chart.destroy();
  }
});

it("undefined features leave the defaults on and preserve the other mount extras", async () => {
  const { target, host } = chartTarget();
  const extras = Object.freeze({ features: undefined, size: { width: 320, height: 200 } });
  const chart = line(target, options, extras);
  try {
    await chart.ready;
    const svg = byClass(host, "axylo-svg")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 320 200");
    const pointer = { clientX: 178, clientY: 100, pointerType: "mouse" };
    svg.dispatch("pointerenter", pointer);
    svg.dispatch("pointermove", pointer);
    expect(byClass(host, "axylo-tooltip")?.textContent).toBe("Series, 10: 5");
  } finally {
    chart.destroy();
  }
});

it("an empty feature list opts a root line out of interaction", async () => {
  const { target, host } = chartTarget();
  const chart = line(target, options, { features: [] });
  try {
    await chart.ready;
    hoverMiddle(host);
    expect(byClass(host, "axylo-tooltip")).toBeNull();
    expect(byClass(host, "axylo-crosshair")).toBeNull();
  } finally {
    chart.destroy();
  }
});

it("a root line uses the supplied tooltip by itself and keeps the lean overloads", async () => {
  expectTypeOf(line).toExtend<typeof leanLine>();
  const { target, host } = chartTarget();
  const chart = line(
    target,
    { ...options, title: "Observations" },
    {
      features: [tooltip({ text: (index) => `Observation ${index + 1}` })],
    },
  );
  try {
    await chart.ready;
    hoverMiddle(host);
    expect(byClass(host, "axylo-tooltip")?.textContent).toBe("Observation 2");
    expect(byClass(host, "axylo-crosshair")).toBeNull();
  } finally {
    chart.destroy();
  }
});

it("a two-argument line from axylo/charts/line stays lean", async () => {
  const { target, host } = chartTarget();
  const chart = leanLine(target, options);
  try {
    await chart.ready;
    hoverMiddle(host);
    expect(byClass(host, "axylo-tooltip")).toBeNull();
    expect(byClass(host, "axylo-crosshair")).toBeNull();
  } finally {
    chart.destroy();
  }
});

it("root compact renders a passive SVG with no pointer listeners or tab stop", async () => {
  const { target, host } = chartTarget();
  const chart = compact(target, {
    values: [2, 5, 8],
    width: 80,
    height: 32,
    label: "Observations",
  });
  try {
    await chart.ready;
    const svg = host.children[0]!;
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toBe("Observations");
    expect(svg.hasAttribute("tabindex")).toBe(false);
    expect(svg.listenerCount()).toBe(0);
    expect(svg.children.map((element) => element.tagName)).toEqual(["path"]);
  } finally {
    chart.destroy();
  }
});
