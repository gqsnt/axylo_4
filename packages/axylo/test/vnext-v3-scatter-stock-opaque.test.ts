import { expect, it } from "vitest";
import { scatterDriver, type ScatterSeries } from "../src/charts/scatter";
import type { RenderEnv } from "../src/shell/contracts";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const svgNS = "http://www.w3.org/2000/svg";
const env: RenderEnv = {
  width: 720,
  height: 360,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};
const count = 10_000;

function cloud(): ScatterSeries {
  const x = new Float64Array(count),
    y = new Float64Array(count);
  // A fixed LCG keeps the fixture deterministic without depending on Math.random.
  let seed = 7;
  for (let i = 0; i < count; i++) {
    seed = (seed * 1_103_515_245 + 12_345) >>> 0;
    x[i] = (seed % 10_000) / 100;
    seed = (seed * 1_103_515_245 + 12_345) >>> 0;
    y[i] = (seed % 10_000) / 100;
  }
  return { x, y };
}

function render(series: ScatterSeries, vars?: Record<string, string>) {
  const doc = new FakeDocument();
  if (vars)
    Object.defineProperty(doc, "defaultView", {
      value: {
        getComputedStyle: () => ({ getPropertyValue: (name: string) => vars[name] ?? "" }),
      },
    });
  const node = doc.createElementNS(svgNS, "svg");
  const result = scatterDriver.prepare(
    { xDomain: [0, 100], yDomain: [0, 100], series: [series] },
    { report() {} },
  );
  if (!result.ok) throw new Error("Fixture was rejected");
  scatterDriver.measureAndRender(result.state, env, node as unknown as SVGSVGElement, 31);
  const marks = node.find((element) => element.getAttribute("class") === "axylo-series")!;
  return {
    paths: marks.all((element: FakeElement) => element.tagName === "path"),
    markers: node.all((element: FakeElement) => element.tagName === "marker"),
  };
}

it("draws a default-colored dense scatter as one opaque path when the browser resolves the stock palette", () => {
  // An unregistered custom property computes to its token text, as the stock sheet writes it.
  const { paths, markers } = render(cloud(), {
    "--axylo-default-series-1": "light-dark(#1f77b4,#4e9fd6)",
  });
  expect(paths).toHaveLength(1);
  expect(markers).toHaveLength(0);
  expect(paths[0]!.getAttribute("fill")).toContain("--axylo-series-1");
});

it("keeps the opaque path when the host overrides the stock slot with an opaque paint", () => {
  for (const paint of ["#1f77b4", "#abc", "rgb(31 119 180)", "rgb(31, 119, 180)"]) {
    const { paths, markers } = render(cloud(), { "--axylo-series-1": paint });
    expect(paths).toHaveLength(1);
    expect(markers).toHaveLength(0);
  }
});

it("keeps alpha stacking for translucent host overrides, opaque-unknown paints and opacity below 1", () => {
  const cases: [ScatterSeries, Record<string, string> | undefined][] = [
    [{ ...cloud(), color: "var(--host-paint)" }, undefined],
    [cloud(), { "--axylo-series-1": "rgb(31 119 180 / 0.2)" }],
    [cloud(), { "--axylo-series-1": "rgba(31, 119, 180, 0.2)" }],
    [cloud(), { "--axylo-series-1": "#3698" }],
    [cloud(), { "--axylo-default-series-1": "#1f77b480" }],
    [{ ...cloud(), opacity: 0.5 }, { "--axylo-series-1": "#1f77b4" }],
    [cloud(), { "--axylo-default-series-1": "light-dark(#1f77b4,#4e9fd680)" }],
    [cloud(), { "--axylo-series-1": "rgb(31, 119, 180, 0.2)" }],
    // An empty value (no stylesheet, or a fake getComputedStyle) is unknown rather than assumed opaque.
    [cloud(), {}],
    // Without getComputedStyle (SSR, fake DOM) the palette variable is unresolved, so it is not assumed opaque.
    [cloud(), undefined],
  ];
  for (const [series, vars] of cases) {
    const { paths, markers } = render(series, vars);
    expect(paths.length + markers.length).toBeGreaterThan(1);
  }
});
