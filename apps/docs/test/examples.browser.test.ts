/**
 * Criterion DX10: every runnable example in the documentation is compiled and rendered from the packed
 * distribution. Run after `npm run build`:
 *
 *   AXYLO_BROWSER=1 npx vitest run --config apps/docs/vitest.config.ts apps/docs/test/examples.browser.test.ts
 *
 * 1. The site build packs both packages with `npm pack` and installs the tarballs into a clean consumer
 *    (apps/docs/lib/consumer.mjs, as tests/dist does), copies the examples into it, and bundles them from
 *    there with esbuild under the `development` condition; nothing may resolve outside the consumer.
 * 2. This test type-checks every example in the consumer, strictly, against the installed declarations with
 *    library checking on, and fails if TypeScript read any declaration from outside the consumer.
 * 3. It opens each example's page in system Chrome and checks the chart's semantic contract (shell/dom.ts):
 *    the expected number of charts; every chart is a <figure role="figure"> with the accessible name its
 *    example gives it and a generated summary as its description, holding one <svg class="axylo-svg"> with
 *    the same name and one polite live region; it draws marks unless the example says it draws none on
 *    purpose (then its hosts show the application's own state text and no chart); the stage takes keyboard
 *    focus and Home announces a reading in the live region; a legend, where there is one, is a named group
 *    of toggle buttons; chart text keeps 3:1 against its background in the light and the dark scheme; no
 *    console error, warning or page error, and no failed request; no diagnostic code is printed that the
 *    example does not say it raises; and the example's own check (test/example-checks.ts): a value from
 *    its data, and the interaction it teaches.
 *
 * Diagnostics reach the application through the mount's sink, never the console, so only the examples that
 * install a sink can show their codes on the page; those are asserted exactly in their own checks.
 *
 * Examples run in America/Los_Angeles, where an instant at UTC midnight is the previous evening, at 760 px.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { buildSite } from "../lib/site.mjs";
import { docsRoot, listExamples, repoRoot } from "../lib/examples.mjs";
import { consumerDir, listFilesOutside, writeConsumerTsconfigs } from "../lib/consumer.mjs";
import { serve } from "../lib/serve.mjs";
import { checks, type Tools } from "./example-checks";

const examples = listExamples();
let server: Awaited<ReturnType<typeof serve>>;
let browser: Browser;

/** Runs tsc in the consumer; returns its errors and the files it read from outside the consumer. */
function typecheck(config: string, allowed: string[] = []): { errors: string; outside: string[] } {
  // Through node itself, so the same call works on Windows, where node_modules/.bin/tsc is a shell script.
  const tsc = path.join(repoRoot, "node_modules/typescript/bin/tsc");
  try {
    const listing = execFileSync(process.execPath, [tsc, "-p", config, "--listFiles"], {
      cwd: consumerDir,
      encoding: "utf8",
      stdio: "pipe",
    });
    return { errors: "", outside: listFilesOutside(listing, allowed) };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string };
    const out = `${e.stdout ?? ""}${e.stderr ?? ""}`;
    return {
      errors:
        out
          .split("\n")
          .filter((l) => /error TS/.test(l))
          .join("\n") ||
        out ||
        String(error),
      outside: [],
    };
  }
}

beforeAll(async () => {
  await buildSite();
  server = await serve(path.join(docsRoot, "dist"));
  browser = await chromium.launch({ channel: "chrome", headless: true });
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

describe("examples type-check in the packed consumer", () => {
  it("browser examples: .ts strict, .html scripts strict under checkJs, library checking on", () => {
    const { browser: config } = writeConsumerTsconfigs();
    const result = typecheck(config);
    expect(result.errors).toBe("");
    expect(result.outside, "declarations read from outside the consumer").toEqual([]);
  });
  it("Node examples (DOM types in lib, as the Diagnostics page says)", () => {
    const { node: config } = writeConsumerTsconfigs();
    // The test example imports Vitest, a tool the consumer does not install.
    const result = typecheck(config, [
      "vitest",
      "@vitest",
      "chai",
      "@types/chai",
      "@types/deep-eql",
      "expect-type",
      "tinyrainbow",
      "@standard-schema",
      "vite",
      "tinybench",
      "tinyexec",
      "pathe",
      "@types/estree",
      "rollup",
      "esbuild",
      "postcss",
      "source-map-js",
      "nanoid",
      "picocolors",
      "lightningcss",
      "rolldown",
      "@rolldown",
      "@oxc-project",
      "obug",
      "std-env",
      "magic-string",
      "@jridgewell",
      "estree-walker",
      "fdir",
      "picomatch",
      "tinyglobby",
      "es-module-lexer",
      "why-is-node-running",
      "detect-libc",
      "assertion-error",
      "@types/node",
      "undici-types",
    ]);
    expect(result.errors).toBe("");
    expect(
      result.outside.filter(
        (f) => /[\\/]node_modules[\\/]axylo[\\/]/.test(f) || /packages[\\/]axylo[\\/]/.test(f),
      ),
    ).toEqual([]);
  });
});

function tools(page: Page): Tools {
  const figure = (i: number) => page.locator("figure.axylo-figure").nth(i);
  const settle = () =>
    page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(null))),
        ),
    );
  return {
    page,
    async value(i, keys) {
      // The stage <svg> is the one tab stop (role="application"); the reading goes to the polite live region.
      await figure(i).locator("svg.axylo-svg").focus();
      for (const key of keys) await page.keyboard.press(key);
      await settle();
      return figure(i).evaluate(
        (f) => f.querySelector(':scope > [aria-live="polite"]')?.textContent ?? "",
      );
    },
    desc: (i) =>
      figure(i).evaluate((f) =>
        (f.getAttribute("aria-describedby") ?? "")
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? "")
          .join(" ")
          .trim(),
      ),
    name: (i) =>
      figure(i).evaluate(
        (f) =>
          (f.getAttribute("aria-labelledby") ?? "")
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent ?? "")
            .join(" ")
            .trim() ||
          (f.getAttribute("aria-label") ?? ""),
      ),
    legend: (i) =>
      figure(i).evaluate((f) =>
        [...f.querySelectorAll(".axylo-legend:not([hidden]) button.axylo-legend-item")].map(
          (b) => ({ label: b.textContent ?? "", pressed: b.getAttribute("aria-pressed") }),
        ),
      ),
    async toggleLegend(i, label) {
      const item = figure(i)
        .locator(".axylo-legend button.axylo-legend-item", { hasText: label })
        .first();
      await item.click();
      await settle();
      return item.getAttribute("aria-pressed");
    },
    async hover(i) {
      // Sweeps the pointer along the middle of the stage until the readout shows: marks need not be at the centre.
      const box = (await figure(i).locator(".axylo-stage").boundingBox())!;
      const tip = figure(i).locator(".axylo-tooltip:not([hidden])").first();
      for (let step = 1; step < 12; step++) {
        await page.mouse.move(box.x + (box.width * step) / 12, box.y + box.height / 2, {
          steps: 3,
        });
        await settle();
        if ((await tip.count()) && (await tip.isVisible())) return (await tip.textContent()) ?? "";
      }
      return "";
    },
    path: (i, k) =>
      figure(i).evaluate(
        (f, k) => f.querySelectorAll("svg.axylo-svg .axylo-line")[k]?.getAttribute("d") ?? "",
        k,
      ),
    text: (selector) =>
      page
        .locator(selector)
        .first()
        .evaluate((e) => e.textContent ?? ""),
    async click(selector) {
      await page.locator(selector).first().click();
      await settle();
    },
    stroke: (i, k) =>
      figure(i).evaluate((f, k) => {
        const line = f.querySelector(`svg.axylo-svg .axylo-line[data-series="${k}"]`);
        return line ? getComputedStyle(line).stroke : "";
      }, k),
    async until(fn, timeout = 8000) {
      await page.waitForFunction(fn, null, { timeout });
    },
  };
}

/** What the page shows of every chart, read in one pass. Compact charts are a bare <svg role="img">. */
function snapshot(page: Page) {
  return page.evaluate(() => {
    const SHAPES = "path,rect,circle,ellipse,line,polyline,polygon,image,use";
    // Everything the chart draws that is not a mark: definitions, axes, grid, and the transient overlays.
    const CHROME =
      "defs,clipPath,.axylo-grid,.axylo-axis,.axylo-overlay,.axylo-backdrop,[data-axylo-transient]";
    const drawn = (root: Element) =>
      [...root.querySelectorAll(SHAPES)].filter((el) => {
        if (el.closest(CHROME)) return false;
        const box = (el as SVGGraphicsElement).getBBox();
        return box.width > 0 || box.height > 0;
      }).length;
    // As a browser computes the name: aria-labelledby first, then aria-label.
    const named = (el: Element) =>
      (el.getAttribute("aria-labelledby") ?? "")
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" ")
        .trim() ||
      (el.getAttribute("aria-label") ?? "");
    const figures = [...document.querySelectorAll("figure.axylo-figure")].map((f) => {
      const svgs = [...f.querySelectorAll("svg.axylo-svg")];
      const svg = svgs[0];
      const legends = [...f.querySelectorAll(".axylo-legend:not([hidden])")];
      return {
        role: f.getAttribute("role"),
        name: named(f),
        label: f.getAttribute("aria-label") ?? "",
        description: (f.getAttribute("aria-describedby") ?? "")
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? "")
          .join(" ")
          .trim(),
        svgs: svgs.length,
        svgRole: svg?.getAttribute("role") ?? null,
        svgName: svg ? named(svg) : "",
        tabindex: svg?.getAttribute("tabindex") ?? null,
        live: f.querySelectorAll(':scope > [aria-live="polite"]').length,
        // A dense series may be rastered: a sized canvas in the stage is drawn data too.
        marks:
          (svg ? drawn(svg) : 0) +
          [...f.querySelectorAll("canvas")].filter((c) => c.width > 0 && c.height > 0).length,
        legends: legends.map((l) => ({
          role: l.getAttribute("role"),
          name: l.getAttribute("aria-label") ?? "",
          items: [...l.querySelectorAll("button.axylo-legend-item")].map((b) => ({
            label: (b.textContent ?? "").trim(),
            pressed: b.getAttribute("aria-pressed"),
          })),
        })),
      };
    });
    const compact = [...document.querySelectorAll("svg.axylo-compact")].map((svg) => ({
      role: svg.getAttribute("role"),
      name: named(svg),
      tabindex: svg.getAttribute("tabindex"),
      marks: drawn(svg),
    }));
    const hosts = [...document.querySelectorAll(".example-target")].map((h) =>
      (h.textContent ?? "").trim(),
    );
    return { figures, compact, hosts };
  });
}

/**
 * The contrast of each chart's text against what is painted behind it (WCAG relative luminance), lowest
 * per chart. Colours are painted on a canvas to read them, so any CSS colour syntax and alpha is handled.
 */
function textContrast(page: Page) {
  return page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const paint = (colors: string[]): [number, number, number] | null => {
      ctx.clearRect(0, 0, 1, 1);
      for (const color of colors) {
        ctx.fillStyle = "#010203";
        ctx.fillStyle = color;
        // An unparsed colour leaves the sentinel in place: reported, never guessed.
        if (ctx.fillStyle === "#010203" && !/^(#010203|rgb\(1, 2, 3\))$/.test(color)) return null;
        ctx.fillRect(0, 0, 1, 1);
      }
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!];
    };
    const luminance = (rgb: [number, number, number]) => {
      const [r, g, b] = rgb.map((v) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const backgroundOf = (el: Element): string[] => {
      // The page canvas first, then every painted ancestor background from the root down.
      const probe = document.createElement("div");
      probe.style.backgroundColor = "Canvas";
      document.body.append(probe);
      const layers = [getComputedStyle(probe).backgroundColor];
      probe.remove();
      const chain: Element[] = [];
      for (let node: Element | null = el; node; node = node.parentElement) chain.unshift(node);
      for (const node of chain) layers.push(getComputedStyle(node).backgroundColor);
      return layers;
    };
    return [...document.querySelectorAll("figure.axylo-figure")].map((f) => {
      const name = f.getAttribute("aria-label") ?? "";
      let lowest = Infinity;
      let unread = "";
      for (const text of f.querySelectorAll("svg.axylo-svg text")) {
        if (!(text.textContent ?? "").trim() || text.closest("[data-axylo-transient]")) continue;
        const style = getComputedStyle(text);
        // Text that is not painted has no contrast to hold: hidden, fully transparent, or stroke-only.
        if (
          text.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) === false ||
          style.fill === "none" ||
          Number(style.fillOpacity) === 0
        )
          continue;
        const layers = backgroundOf(text);
        const behind = paint(layers);
        const ink = paint([...layers, style.fill]);
        if (!behind || !ink) {
          unread = `${style.fill} on ${layers.join(" / ")}`;
          continue;
        }
        const [hi, lo] = [luminance(ink), luminance(behind)].sort((a, b) => b - a);
        lowest = Math.min(lowest, (hi! + 0.05) / (lo! + 0.05));
      }
      return { name, lowest, unread };
    });
  });
}

describe("examples render in Chrome from the packed packages", () => {
  it("every example has its own check, and every check an example", () => {
    expect(examples.map((e) => e.name).filter((name) => !(name in checks))).toEqual([]);
    expect(Object.keys(checks).filter((name) => !examples.some((e) => e.name === name))).toEqual(
      [],
    );
  });

  it.each(examples.map((example) => [example.repoFile, example] as const))(
    "%s",
    async (_file, example) => {
      const context = await browser.newContext({
        viewport: { width: 760, height: 900 },
        locale: "en-US",
        timezoneId: "America/Los_Angeles",
        colorScheme: "light",
      });
      const page = await context.newPage();
      const problems: string[] = [];
      const codes = new Set<string>();
      page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
      page.on("console", (message) => {
        const text = message.text();
        const printed = [...text.matchAll(/\bAX\d{3}\b/g)].map((m) => m[0]);
        for (const code of printed) codes.add(code);
        if (message.type() === "error") problems.push(`console.error: ${text}`);
        if (message.type() === "warning" && printed.length === 0)
          problems.push(`console.warn: ${text}`);
      });
      page.on("requestfailed", (request) => problems.push(`request failed: ${request.url()}`));
      page.on("response", (response) => {
        if (response.status() >= 400) problems.push(`HTTP ${response.status()}: ${response.url()}`);
      });
      await page.goto(server.url(`examples/${example.name}.html`));

      const check = checks[example.name]!;
      const where = example.repoFile;
      // Ready when the expected charts exist and each stage has been drawn into.
      await page.waitForFunction(
        ({ charts, compact }) => {
          const figures = [...document.querySelectorAll("figure.axylo-figure")];
          return (
            figures.length === charts &&
            document.querySelectorAll("svg.axylo-compact").length === compact &&
            figures.every((f) => (f.querySelector("svg.axylo-svg")?.childElementCount ?? 0) > 0)
          );
        },
        { charts: check.charts, compact: check.compact ?? 0 },
        { timeout: 15_000 },
      );
      await page.evaluate(
        () =>
          new Promise((resolve) => {
            let n = 0;
            const tick = () => (++n < 3 ? requestAnimationFrame(tick) : resolve(null));
            requestAnimationFrame(tick);
          }),
      );

      const seen = await snapshot(page);
      expect(seen.figures.length, `${where}: charts`).toBe(check.charts);
      expect(seen.compact.length, `${where}: compact charts`).toBe(check.compact ?? 0);
      if (check.names)
        expect(
          [...seen.figures, ...seen.compact].map((c) => c.name).sort(),
          `${where}: accessible names`,
        ).toEqual([...check.names].sort());

      if (example.noMarks) {
        // The application owns loading, empty and error wording: its hosts say so, and nothing is charted.
        expect(
          seen.figures.reduce((sum, f) => sum + f.marks, 0) + seen.compact.length,
          `${where}: no marks`,
        ).toBe(0);
        expect(seen.hosts.length, `${where}: hosts`).toBeGreaterThan(0);
        for (const host of seen.hosts)
          expect(host, `${where}: a state text in every host`).not.toBe("");
      }
      for (const [i, chart] of seen.figures.entries()) {
        const what = `${where}: "${chart.name}"`;
        expect(chart.role, `${what} figure role`).toBe("figure");
        expect(chart.name, `${where}: accessible name`).not.toBe("");
        expect(chart.description, `${what} described by its summary`).not.toBe("");
        expect(chart.svgs, `${what} one stage svg`).toBe(1);
        // The stage carries the chart's own label; a title heading may rename the figure around it.
        expect(chart.svgName, `${what} stage name`).toBe(chart.label || chart.name);
        expect(chart.live, `${what} one polite live region`).toBe(1);
        // A focusable stage is an application with one tab stop; a static one is an image with none.
        expect(
          [
            ["application", "0"],
            ["img", null],
          ],
          `${what} stage role and tab stop`,
        ).toContainEqual([chart.svgRole, chart.tabindex]);
        if (!example.noMarks) expect(chart.marks, `${what} draws marks`).toBeGreaterThan(0);
        for (const legend of chart.legends) {
          expect(legend.role, `${what} legend role`).toBe("group");
          expect(legend.name, `${what} legend name`).not.toBe("");
          expect(legend.items.length, `${what} legend items`).toBeGreaterThan(0);
          for (const item of legend.items) {
            expect(item.label, `${what} legend item label`).not.toBe("");
            expect(["true", "false"], `${what} legend item "${item.label}" is a toggle`).toContain(
              item.pressed,
            );
          }
        }
        if (chart.svgRole === "application" && !example.noMarks) {
          const stage = page.locator("figure.axylo-figure").nth(i).locator("svg.axylo-svg");
          await stage.focus();
          expect(
            await stage.evaluate((svg) => document.activeElement === svg),
            `${what} stage takes focus`,
          ).toBe(true);
          // From no reading focus, Home moves to the first point and announces it.
          expect(await tools(page).value(i, ["Home"]), `${what} keyboard reading`).not.toBe("");
        }
      }
      for (const chart of seen.compact) {
        expect(chart.role, `${where}: compact role`).toBe("img");
        expect(chart.name, `${where}: compact accessible name`).not.toBe("");
        expect(chart.tabindex, `${where}: compact has no tab stop`).toBeNull();
        expect(chart.marks, `${where}: compact "${chart.name}" draws marks`).toBeGreaterThan(0);
      }

      await check.run?.(tools(page));

      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForTimeout(200);
        for (const chart of await textContrast(page)) {
          expect(
            chart.unread,
            `${where}: "${chart.name}" ${scheme} text colour could not be read`,
          ).toBe("");
          // Infinity when the chart writes no text: nothing to compare.
          expect(
            chart.lowest,
            `${where}: "${chart.name}" ${scheme} text contrast`,
          ).toBeGreaterThanOrEqual(3);
        }
      }

      expect(problems, `${where}: errors`).toEqual([]);
      expect(
        [...codes].filter((code) => !example.raises.includes(code)),
        `${where}: diagnostics printed but not declared`,
      ).toEqual([]);
      await context.close();
    },
    60_000,
  );
});
