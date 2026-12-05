/**
 * An omitted option must render like its explicit default and differ from an alternative. The probes use
 * the public vNext chart options and the packed script-tag build, just like the documentation examples.
 */
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright-core";
import type * as Axylo from "axylo";
import { buildSite } from "../lib/site.mjs";
import { docsRoot } from "../lib/examples.mjs";
import { serve } from "../lib/serve.mjs";

type Options = {
  area: Axylo.AreaOptions;
  bar: Axylo.BarOptions;
  donut: Axylo.DonutOptions;
  histogram: Axylo.HistogramOptions;
  scatter: Axylo.ScatterOptions;
};
type Probe = {
  [K in keyof Options]: {
    readonly kind: K;
    readonly name: string;
    readonly omitted: Options[K];
    readonly explicit: Options[K];
    readonly alternative: Options[K];
  };
}[keyof Options];

const series = [
  { name: "First", values: [2, 5, 3, 6] },
  { name: "Second", values: [4, 1, 3, 2] },
];
const area = { label: "Daily counts", data: { x: [1, 2, 3, 4], series } };
const bar = { label: "Daily counts", categories: ["A", "B", "C", "D"], series };
const donut = {
  label: "Shares",
  data: [
    { label: "First", value: 8 },
    { label: "Second", value: 3 },
  ],
};
const histogram = { label: "Samples", values: Array.from({ length: 20 }, (_, i) => i + 1) };
const pointSeries = { name: "Points", x: [1, 2, 3], y: [3, 1, 4] };
const scatter = { label: "Positions", series: [pointSeries] };
const probes: readonly Probe[] = [
  {
    kind: "area",
    name: "stacked",
    omitted: area,
    explicit: { ...area, stacked: false },
    alternative: { ...area, stacked: true },
  },
  {
    kind: "area",
    name: "baseline",
    omitted: area,
    explicit: { ...area, baseline: "zero" },
    alternative: { ...area, baseline: "wiggle" },
  },
  {
    kind: "bar",
    name: "mode",
    omitted: bar,
    explicit: { ...bar, mode: "grouped" },
    alternative: { ...bar, mode: "stacked" },
  },
  {
    kind: "bar",
    name: "orientation",
    omitted: bar,
    explicit: { ...bar, orientation: "vertical" },
    alternative: { ...bar, orientation: "horizontal" },
  },
  {
    kind: "histogram",
    name: "bins",
    omitted: histogram,
    explicit: { ...histogram, bins: "fd" },
    alternative: { ...histogram, bins: 2 },
  },
  {
    kind: "scatter",
    name: "series radius",
    omitted: scatter,
    explicit: { ...scatter, series: [{ ...pointSeries, radius: 3 }] },
    alternative: { ...scatter, series: [{ ...pointSeries, radius: 6 }] },
  },
  {
    kind: "scatter",
    name: "series opacity",
    omitted: scatter,
    explicit: { ...scatter, series: [{ ...pointSeries, opacity: 1 }] },
    alternative: { ...scatter, series: [{ ...pointSeries, opacity: 0.5 }] },
  },
  {
    kind: "donut",
    name: "innerRadiusRatio",
    omitted: donut,
    explicit: { ...donut, innerRadiusRatio: 0.58 },
    alternative: { ...donut, innerRadiusRatio: 0.3 },
  },
  {
    kind: "donut",
    name: "labels",
    omitted: donut,
    explicit: { ...donut, labels: "auto" },
    alternative: { ...donut, labels: "side" },
  },
];

type ScriptTag = { readonly Axylo: typeof Axylo };
let server: Awaited<ReturnType<typeof serve>>;
let browser: Browser;

beforeAll(async () => {
  await buildSite();
  server = await serve(path.join(docsRoot, "dist"));
  browser = await chromium.launch({ channel: "chrome", headless: true });
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function signature(kind: Probe["kind"], options: Probe["omitted"]): Promise<string> {
  const page = await browser.newPage({ viewport: { width: 700, height: 700 }, locale: "en-US" });
  try {
    await page.goto(server.url("examples/script-tag.html"));
    return await page.evaluate(
      async ({ kind, options }) => {
        const host = document.createElement("div");
        document.body.replaceChildren(host);
        const lib = (window as unknown as ScriptTag).Axylo;
        const mount = lib[kind] as (
          element: HTMLElement,
          options: Probe["omitted"],
          settings: { size: { width: number; height: number } },
        ) => { ready: Promise<void> };
        await mount(host, options, { size: { width: 640, height: 320 } }).ready;
        return host
          .querySelector("figure")!
          .outerHTML.replace(/axylo-(?:s-|clip-|area-fade-)\d+/g, "axylo-id");
      },
      { kind, options },
    );
  } finally {
    await page.close();
  }
}

describe("documented defaults are what the chart does without the option", () => {
  it.each(probes)("$kind $name", async ({ kind, omitted, explicit, alternative }) => {
    const actual = await signature(kind, omitted);
    expect(await signature(kind, explicit)).toBe(actual);
    expect(await signature(kind, alternative)).not.toBe(actual);
  });
});

describe("editorial line uses compact formatting for ticks and the keyboard reading", () => {
  const cases = [
    { data: [123456.75, 1], read: "value", expected: "123.45675K" },
    { data: [0.000123456, 1], read: "value", expected: "0.000123456" },
    { data: [0, 50000], read: "ticks", expected: "50K" },
    { data: [0, 2000000], read: "ticks", expected: "2M" },
  ] as const;

  it.each(cases)("$read contains $expected", async ({ data, read, expected }) => {
    const page = await browser.newPage({ viewport: { width: 700, height: 700 }, locale: "en-US" });
    try {
      await page.goto(server.url("examples/script-tag.html"));
      const text = await page.evaluate(
        async ({ data, read }) => {
          document.documentElement.lang = "en-US";
          const host = document.createElement("div");
          document.body.replaceChildren(host);
          const { line } = (window as unknown as ScriptTag).Axylo;
          const chart = line(
            host,
            { label: "Daily values", data: { x: [1, 2], series: [{ values: data }] } },
            { size: { width: 640, height: 320 } },
          );
          await chart.ready;
          if (read === "ticks")
            return [...host.querySelectorAll("svg.axylo-svg .axylo-axis.axylo-y text")]
              .map((e) => e.textContent)
              .join(" ");
          const plot = host.querySelector<SVGSVGElement>('svg.axylo-svg[role="application"]')!;
          plot.focus();
          plot.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true }),
          );
          return host.querySelector('figure.axylo-figure > [aria-live="polite"]')!.textContent;
        },
        { data, read },
      );
      expect(text).toContain(expected);
    } finally {
      await page.close();
    }
  });
});
