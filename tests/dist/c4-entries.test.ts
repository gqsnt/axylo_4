import { build } from "esbuild";
import { expect, it } from "vitest";
import { FakeDocument, FakeElement } from "../../packages/axylo/test/hierarchy/fake-dom.js";
import type * as Geo from "../../packages/geo/src/index.js";
import { fixture, fixtureGuard } from "./paths.js";

const cwd = fixture("npm");
type Root = typeof import("axylo");
type Compact = typeof import("axylo/charts/compact").compact;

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

function consumer(contents: string, condition: "production" | "development") {
  return build({
    stdin: { contents, resolveDir: cwd },
    absWorkingDir: cwd,
    bundle: true,
    minify: true,
    write: false,
    format: "esm",
    target: "es2022",
    conditions: [condition],
    plugins: [fixtureGuard([cwd])],
    logLevel: "silent",
  });
}

async function packedExports<Exports>(
  contents: string,
  condition: "production" | "development",
): Promise<Exports> {
  const { outputFiles } = await consumer(contents, condition);
  const code = Buffer.from(outputFiles[0]!.contents).toString("base64");
  return (await import(`data:text/javascript;base64,${code}`)) as Exports;
}

async function hover(
  mount: (element: HTMLElement) => { ready: Promise<void>; destroy(): void },
  x: number,
  y: number,
) {
  const doc = new ChartDocument();
  const host = doc.createElement("div");
  doc.body.append(host);
  const chart = mount(host as unknown as HTMLElement);
  try {
    await chart.ready;
    const svg = host.find((element) => element.getAttribute("class") === "axylo-svg");
    expect(svg).not.toBeNull();
    const pointer = { clientX: x, clientY: y, pointerType: "mouse" };
    svg!.dispatch("pointerenter", pointer);
    svg!.dispatch("pointermove", pointer);
    return host.find((element) => element.getAttribute("class") === "axylo-tooltip")?.textContent;
  } finally {
    chart.destroy();
  }
}

for (const condition of ["production", "development"] as const) {
  for (const specifier of ["axylo", "@axylo/geo", "@axylo/ssr", "@axylo/web-components"]) {
    it(`a packed ${condition} bare import of ${specifier} is 0 B`, async () => {
      const { outputFiles } = await consumer(`import ${JSON.stringify(specifier)};`, condition);
      expect(outputFiles[0]!.contents).toHaveLength(0);
    });
  }

  it(`packed ${condition} line defaults to hover only at the root`, async () => {
    const entries = await packedExports<{
      rootLine: Root["line"];
      leanLine: Root["line"];
      familyLine: Root["line"];
      compact: Compact;
      leanCompact: Compact;
      mount: Root["mount"];
      shellMount: Root["mount"];
    }>(
      `
      export { line as rootLine, compact, mount } from 'axylo';
      export { line as leanLine } from 'axylo/charts/line';
      export { line as familyLine } from 'axylo/cartesian';
      export { compact as leanCompact } from 'axylo/charts/compact';
      export { mount as shellMount } from 'axylo/shell';
    `,
      condition,
    );
    expect(entries.familyLine).toBe(entries.leanLine);
    expect(entries.compact).toBe(entries.leanCompact);
    expect(entries.mount).toBe(entries.shellMount);

    const options: import("axylo").LineOptions = {
      label: "Orders",
      data: { x: [0, 10, 20], series: [{ name: "Orders", values: [4, 7, 11] }] },
      yDomain: [0, 12],
    };
    expect(await hover((element) => entries.rootLine(element, options), 338, 123)).toBe(
      "Orders, 10: 7",
    );
    expect(
      await hover((element) => entries.rootLine(element, options, { features: [] }), 338, 123),
    ).toBeUndefined();
    expect(await hover((element) => entries.leanLine(element, options), 338, 123)).toBeUndefined();
  });

  it(`packed ${condition} geo exposes interactive charts at the root and lean charts on the subpaths`, async () => {
    const entries = await packedExports<{
      choropleth: typeof Geo.choropleth;
      geoBubble: typeof Geo.geoBubble;
      geoFlow: typeof Geo.geoFlow;
      leanChoropleth: typeof Geo.choropleth;
      leanGeoBubble: typeof Geo.geoBubble;
      leanGeoFlow: typeof Geo.geoFlow;
    }>(
      `
      export { choropleth, geoBubble, geoFlow } from '@axylo/geo';
      export { choropleth as leanChoropleth } from '@axylo/geo/choropleth';
      export { geoBubble as leanGeoBubble } from '@axylo/geo/bubble';
      export { geoFlow as leanGeoFlow } from '@axylo/geo/flow';
    `,
      condition,
    );
    expect(entries.choropleth).not.toBe(entries.leanChoropleth);
    expect(entries.geoBubble).not.toBe(entries.leanGeoBubble);
    expect(entries.geoFlow).not.toBe(entries.leanGeoFlow);

    const options: Geo.ChoroplethOptions = {
      topology: {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            id: "zone",
            properties: { name: "Zone" },
            geometry: {
              type: "Polygon",
              coordinates: [
                [
                  [0, 0],
                  [2, 0],
                  [2, 2],
                  [0, 2],
                  [0, 0],
                ],
              ],
            },
          },
        ],
      },
      values: { zone: 7 },
      projection: "identity",
    };
    // Symmetric padding puts the centre of the square at the centre of the chart.
    expect(await hover((element) => entries.choropleth(element, options), 320, 150)).toBe(
      "Zone (zone): 7.",
    );
    expect(
      await hover((element) => entries.leanChoropleth(element, options), 320, 150),
    ).toBeUndefined();
  });
}
