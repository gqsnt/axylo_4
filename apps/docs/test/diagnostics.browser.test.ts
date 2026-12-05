/**
 * Criterion DX4, on the built site. Check the reference links and run each published fixture
 * through the packed browser bundle, comparing the sink, chart handle, and reference output.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser } from "playwright-core";
import type {
  ChartDriver,
  Diagnostic,
  ShellChart,
} from "../../../packages/axylo/src/shell/contracts";
import { buildSite } from "../lib/site.mjs";
import { docsRoot } from "../lib/examples.mjs";
import { serve } from "../lib/serve.mjs";
import { diagnostics } from "../data/diagnostics.mjs";

let server: Awaited<ReturnType<typeof serve>>;
let browser: Browser;
const dist = path.join(docsRoot, "dist");

beforeAll(async () => {
  await buildSite();
  server = await serve(dist);
  browser = await chromium.launch({ channel: "chrome", headless: true });
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

type Options = { readonly strict: boolean };
type Fixture = {
  label?: string;
  driver: string;
  options: string;
  size?: { width: number; height: number };
  field?: string;
  index?: number;
  count?: number;
  rejects?: string;
};

const inputs = diagnostics.flatMap((entry) =>
  [entry, ...(entry.cases ?? [])].map((fixture: Fixture, i) => ({
    code: entry.code,
    severity: entry.level,
    fixture,
    i,
    name: entry.code + (i ? " — " + fixture.label : ""),
  })),
);

it("builds and links a reference page for every documented code", () => {
  const built = fs.readdirSync(path.join(dist, "diagnostics")).sort();
  const expected = diagnostics.map(({ code }) => code + ".html").sort();
  expect(built).toEqual(expected);
  const html = fs.readFileSync(path.join(dist, "diagnostics.html"), "utf8");
  for (const file of expected) expect(html).toContain(`href="diagnostics/${file}"`);
});

describe("packed browser diagnostics match the reference", () => {
  it.each(inputs)("$name", async ({ code, severity, fixture, i }) => {
    const context = await browser.newContext({ locale: "en-US", deviceScaleFactor: 1 });
    try {
      const page = await context.newPage();
      await page.goto(server.url(`diagnostics/${code}.html`));
      const shown = (await page.locator(`#output-${i} code`).innerText()).trim().split("\n");
      await page.goto(server.url("examples/script-tag.html"));
      for (const strict of [false, true]) {
        const run = await page.evaluate(
          async ({ fixture, strict }) => {
            type Driver = ChartDriver<Options, unknown, unknown>;
            type Chart = ShellChart<Options, unknown>;
            const lib = (
              window as unknown as {
                Axylo: {
                  mount: (
                    target: HTMLElement,
                    driver: Driver,
                    args: {
                      options: Options;
                      size: { width: number; height: number };
                      sink: { report: (diagnostic: Diagnostic) => void };
                    },
                  ) => Chart;
                } & Record<string, Driver>;
              }
            ).Axylo;
            const target = document.createElement("div");
            document.body.append(target);
            const heard: Diagnostic[] = [];
            let chart: Chart | undefined;
            try {
              const options: Options = { ...new Function(`return (${fixture.options})`)(), strict };
              chart = lib.mount(target, lib[fixture.driver]!, {
                options,
                size: fixture.size ?? { width: 640, height: 360 },
                sink: { report: (diagnostic) => heard.push(diagnostic) },
              });
              await chart.ready;
              return { rejected: false, heard, stored: chart.diagnostics() };
            } catch (error) {
              if (!(error instanceof Error) || !error.message.startsWith("axylo/shell: options rejected"))
                throw error;
              return { rejected: true, heard, stored: [] };
            } finally {
              chart?.destroy();
              target.remove();
            }
          },
          { fixture, strict },
        );

        const rejected = fixture.rejects === "always" || (strict && fixture.rejects === "strict");
        expect(run.rejected, `strict=${strict}`).toBe(rejected);
        const matching = run.heard.filter(
          (d) =>
            d.code === code &&
            d.severity === severity &&
            d.field === fixture.field &&
            d.index === fixture.index &&
            d.count === fixture.count,
        );
        expect(matching.length).toBeGreaterThan(0);
        if (!rejected)
          for (const diagnostic of matching) expect(run.stored).toContainEqual(diagnostic);
        if (!strict) {
          const lines = matching.map((d) => `${d.code} (${d.severity}): ${d.message}`);
          for (const line of shown) expect(lines).toContain(line);
        }
      }
    } finally {
      await context.close();
    }
  });
});
