/**
 * Check the documented theme defaults on charts rendered in light and dark pages. Resolve the expected
 * colours from the packed stylesheet and check where the chart and its features actually paint them.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser } from "playwright-core";
import type * as Axylo from "axylo";
import { buildSite } from "../lib/site.mjs";
import { readThemeDefaults } from "../lib/theme.mjs";
import { docsRoot } from "../lib/examples.mjs";
import { installed } from "../lib/consumer.mjs";
import { serve } from "../lib/serve.mjs";
import { tokens } from "../data/tokens.mjs";

let server: Awaited<ReturnType<typeof serve>>;
let browser: Browser;
let theme: ReturnType<typeof readThemeDefaults>;

beforeAll(async () => {
  await buildSite();
  theme = readThemeDefaults(
    fs.readFileSync(path.join(installed("axylo"), "dist/axylo.css"), "utf8"),
  );
  server = await serve(path.join(docsRoot, "dist"));
  browser = await chromium.launch({ channel: "chrome", headless: true });
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

const rgb = (hex: string) => {
  const h =
    hex.length === 4
      ? hex
          .slice(1)
          .split("")
          .map((c) => c + c)
          .join("")
      : hex.slice(1, 7);
  return `rgb(${parseInt(h.slice(0, 2), 16)}, ${parseInt(h.slice(2, 4), 16)}, ${parseInt(h.slice(4, 6), 16)})`;
};
const documentedDefault = (name: string) => tokens.find((t) => t.name === name)?.default;

describe("documented defaults are the painted colours", () => {
  it.each(["light", "dark"] as const)(
    "%s",
    async (scheme) => {
      const context = await browser.newContext({
        viewport: { width: 760, height: 700 },
        colorScheme: scheme,
      });
      try {
        const page = await context.newPage();
        await page.goto(server.url("examples/script-tag.html"));
        await page.evaluate(async () => {
          const target = document.createElement("div");
          target.id = "theme-line";
          const note = document.createElement("div");
          document.body.replaceChildren(target, note);
          const { line, cartesian } = (window as unknown as { Axylo: typeof Axylo }).Axylo;
          const x = [1, 2, 3, 4];
          const size = { width: 640, height: 250 };
          await Promise.all([
            line(
              target,
              {
                label: "Two series",
                data: {
                  x,
                  series: [
                    { name: "a", values: x },
                    { name: "b", values: x.map((i) => 5 - i) },
                  ],
                },
              },
              { size },
            ).ready,
            cartesian(
              note,
              {
                label: "A reversed range",
                layers: [{ kind: "band", x: [1, 2], low: [4, 2], high: [1, 3] }],
              },
              { size, focusable: false },
            ).ready,
          ]);
        });
        await page.keyboard.press("Tab");
        const painted = await page.evaluate(() => {
          // Check every element using a token. An absent, unpainted or mixed group must fail.
          const painted = (selector: string, property: "stroke" | "fill" | "outlineColor") => {
            const paints = [
              ...new Set(
                [...document.querySelectorAll(selector)].map((e) => getComputedStyle(e)[property]),
              ),
            ];
            return paints.length === 1
              ? paints[0]!
              : paints.length
                ? `mixed: ${paints.join(" / ")}`
                : "missing";
          };
          const svg = "#theme-line svg.axylo-svg";
          // Series are numbered from 1 in the tokens and from 0 in `data-series`.
          const series = (k: number) =>
            painted(`${svg} path.axylo-line[data-series="${k - 1}"]`, "stroke");
          return {
            "--axylo-axis": painted(`${svg} .axylo-axis text`, "fill"),
            "--axylo-grid": painted(`${svg} .axylo-grid path`, "stroke"),
            "--axylo-series-1": series(1),
            "--axylo-series-2": series(2),
            "--axylo-muted": painted("svg.axylo-svg text.axylo-note", "fill"),
            "--axylo-focus": painted(`${svg}[role="application"]:focus-visible`, "outlineColor"),
          };
        });
        // The reference line comes from the annotations feature in the packed module example.
        await page.goto(server.url("examples/line-features.html"));
        const references = page.locator("svg.axylo-svg .axylo-annotation-line");
        await references.first().waitFor({ state: "attached" });
        const reference = await references.evaluateAll((nodes) =>
          nodes.map((node) => getComputedStyle(node).stroke),
        );
        const expected = (name: string) =>
          rgb((theme[scheme] as Record<string, string>)[documentedDefault(name)!]!);
        expect(painted).toEqual(
          Object.fromEntries(Object.keys(painted).map((name) => [name, expected(name)])),
        );
        expect(reference).toEqual([expected("--axylo-reference")]);
      } finally {
        await context.close();
      }
    },
    60_000,
  );
});
