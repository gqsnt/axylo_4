/**
 * Every `.ts` example of the documentation, rendered in Node with @axylo/ssr (no browser, no DOM).
 *
 * Each example runs as written. The chart calls it makes (`line(host, options)`, `mount(host, driver, …)`)
 * are intercepted at the package boundary, and the options it built are rendered with `renderToString` and
 * the driver the same module exports for that call (`line` → `lineDriver`). For every chart the test checks:
 *
 * - it renders without throwing, and no attribute carries NaN, Infinity or undefined;
 * - it draws marks (shapes outside `<defs>`, the gridlines `.axylo-grid` and the axes `.axylo-axis`), unless
 *   the example says "Draws no marks on purpose";
 * - the semantic contract of the shell skeleton (packages/axylo/src/shell/dom.ts): a `figure` with
 *   role="figure", the example's own label as accessible name, described by a non-empty hidden summary; a
 *   focusable `svg` with role="application" and the same name; and a polite, atomic live region;
 * - the diagnostics its drivers report are exactly the codes of its "Raises AX… on purpose" comment
 *   (lib/examples.mjs), no more and no fewer.
 *
 * What this cannot see: features (legend, tooltip, stream, zoom), which only run in a mounted chart, and
 * anything an example does later from a timer or an event. Those belong to examples.browser.test.ts.
 *
 * `axylo` resolves to the built package, as for a reader: run `npm run build` first.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { ChartDriver } from "axylo/shell";
// The package's own source entry: the workspace does not link @axylo/ssr into node_modules.
import { renderToString } from "../../../packages/ssr/src/index.js";
import { examplesDir, listExamples, repoRoot } from "../lib/examples.mjs";

type AnyDriver = ChartDriver<unknown, unknown, unknown, unknown>;
interface Capture {
  readonly call: string;
  readonly driver: AnyDriver;
  readonly options: unknown;
}

/** The specifiers through which the examples reach a chart call. Feature and helper subpaths stay real. */
const CHART_ENTRIES = ["axylo", "axylo/charts/line", "axylo/charts/line-base", "axylo/charts/bar"];
/**
 * The base line (axylo/charts/line-base) is a renderer of its own with no driver to hand to @axylo/ssr. It
 * takes the same LineOptions, so its example is rendered with `lineDriver`: that checks the options, the
 * summary and the diagnostics of the example, not the base renderer's own drawing.
 */
const DRIVER_ELSEWHERE: Record<string, Record<string, string>> = {
  "axylo/charts/line-base": { line: "lineDriver" },
};
const captures: Capture[] = [];

/**
 * Stands for whatever a chart call or the page would hand back (a chart, its capabilities, an element):
 * every read, call and write succeeds and does nothing. Not thenable, so awaiting one returns it.
 */
const inert: unknown = new Proxy(function () {}, {
  get: (_target, key) =>
    key === "then" ? undefined : key === Symbol.toPrimitive ? () => "" : inert,
  apply: () => inert,
  construct: () => inert as object,
  set: () => true,
});

/** A chart handle whose `update(options)` is rendered too: an update is the same driver with new options. */
function handleFor(capture: Capture): unknown {
  return new Proxy(function () {}, {
    get: (_target, key) => {
      if (key === "then") return undefined;
      if (key === "update")
        return (options: unknown) => {
          captures.push({ ...capture, call: `${capture.call}.update`, options });
        };
      return inert;
    },
    set: () => true,
  });
}

function record(call: string, driver: AnyDriver, options: unknown): unknown {
  const capture = { call, driver, options };
  captures.push(capture);
  return handleFor(capture);
}

/** The module with each chart call (`name` beside `nameDriver`) and `mount` replaced by a recorder. */
function recording(
  real: Record<string, unknown>,
  root: Record<string, unknown>,
  elsewhere: Record<string, string> = {},
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...real };
  for (const name of Object.keys(real)) {
    const driver =
      real[`${name}Driver`] ?? (name in elsewhere ? root[elsewhere[name]!] : undefined);
    if (typeof real[name] === "function" && driver) {
      out[name] = (_element: unknown, options: unknown) =>
        record(name, driver as AnyDriver, options);
    }
  }
  if (typeof real.mount === "function") {
    out.mount = (_element: unknown, driver: AnyDriver, mounted: { options: unknown }) =>
      record("mount", driver, mounted.options);
  }
  return out;
}

const SHAPE = /^(?:path|rect|circle|ellipse|line|polyline|polygon)$/;
/** Shapes outside the definitions, the gridlines and the axes: what the chart draws for its data. */
function countMarks(svg: string): number {
  let marks = 0;
  let inFurniture = 0;
  const open: boolean[] = [];
  for (const tag of svg.matchAll(/<(\/)?([\w:-]+)((?:\s[^<>]*?)?)(\/)?>/g)) {
    const name = tag[2]!;
    const attrs = tag[3] ?? "";
    if (tag[1]) {
      if (open.pop()) inFurniture--;
      continue;
    }
    const furniture = name === "defs" || /\sclass="[^"]*\baxylo-(?:grid|axis)\b/.test(attrs);
    if (
      !inFurniture &&
      !furniture &&
      SHAPE.test(name) &&
      !(name === "path" && /\sd=""/.test(attrs))
    )
      marks++;
    if (!tag[4]) {
      open.push(furniture);
      if (furniture) inFurniture++;
    }
  }
  return marks;
}

const unescape = (text: string) =>
  text.replace(
    /&(amp|lt|gt|quot|#39);/g,
    (_m, name: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[name]!,
  );
/** The opening tag of the first `tag` element in `html`, as attribute name → value. */
function attributes(html: string, tag: string): Record<string, string> {
  const open = new RegExp(`<${tag}(\\s[^>]*)?>`).exec(html);
  if (!open) throw new Error(`no <${tag}> in the rendered figure`);
  return Object.fromEntries(
    [...(open[1] ?? "").matchAll(/\s([\w:-]+)="([^"]*)"/g)].map((m) => [m[1]!, unescape(m[2]!)]),
  );
}

const examples = listExamples().filter(
  (example) =>
    example.ext === "ts" && path.dirname(path.join(repoRoot, example.repoFile)) === examplesDir,
);

beforeAll(() => {
  for (const entry of CHART_ENTRIES) {
    vi.doMock(entry, async (importOriginal) =>
      recording(
        await importOriginal<Record<string, unknown>>(),
        await vi.importActual<Record<string, unknown>>("axylo"),
        DRIVER_ELSEWHERE[entry],
      ),
    );
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  captures.length = 0;
});

describe("every .ts example renders with @axylo/ssr", () => {
  it("finds the examples", () => {
    expect(examples.length).toBeGreaterThan(50);
  });

  it.each(examples.map((example) => [example.repoFile, example] as const))(
    "%s",
    async (_file, example) => {
      // The page an example expects: hosts it finds by id, and a window it may listen on. Timers never fire.
      vi.stubGlobal("document", inert);
      vi.stubGlobal("window", inert);
      vi.stubGlobal("addEventListener", () => {});
      vi.stubGlobal("setInterval", () => 0);
      vi.stubGlobal("setTimeout", () => 0);
      vi.stubGlobal("requestAnimationFrame", () => 0);

      await import(/* @vite-ignore */ pathToFileURL(path.join(examplesDir, example.file)).href);
      const charts = [...captures];
      vi.unstubAllGlobals();

      const codes = new Set<string>();
      let marks = 0;
      charts.forEach((chart, index) => {
        const where = `${example.repoFile}: ${chart.call} #${index + 1}`;
        const label = (chart.options as { label?: unknown }).label;
        expect(
          typeof label === "string" && label.trim() !== "",
          `${where}: the options carry a label`,
        ).toBe(true);

        const out = renderToString(chart.driver, chart.options, { idPrefix: `example-${index}` });
        for (const diagnostic of out.diagnostics) codes.add(diagnostic.code);
        marks += countMarks(out.svg);
        expect(
          out.html.match(/="[^"]*\b(?:NaN|Infinity|undefined)\b[^"]*"/g) ?? [],
          `${where}: attributes without a value`,
        ).toEqual([]);

        const figure = attributes(out.html, "figure");
        expect(figure.role, `${where}: figure role`).toBe("figure");
        expect(figure["aria-label"], `${where}: accessible name`).toBe((label as string).trim());
        expect(figure.class?.split(" "), `${where}: figure class`).toContain("axylo-figure");

        const summary = attributes(out.html, "p");
        expect(summary.id, `${where}: the summary describes the figure`).toBe(
          figure["aria-describedby"],
        );
        expect(summary.id, `${where}: summary id`).not.toBe("");
        expect(out.summary.trim(), `${where}: summary text`).not.toBe("");
        expect(
          unescape(/<p\s[^>]*>([^<]*)<\/p>/.exec(out.html)?.[1] ?? ""),
          `${where}: the summary is in the figure`,
        ).toBe(out.summary);

        const svg = attributes(out.html, "svg");
        expect(svg.role, `${where}: plot role`).toBe("application");
        expect(svg.tabindex, `${where}: the plot is focusable`).toBe("0");
        expect(svg["aria-label"], `${where}: plot name`).toBe(figure["aria-label"]);

        const live =
          /<div class="axylo-sr axylo-visually-hidden" aria-live="polite" aria-atomic="true"><\/div><\/figure>$/.test(
            out.html,
          );
        expect(live, `${where}: an empty polite, atomic live region closes the figure`).toBe(true);
      });

      if (example.noMarks) {
        expect(marks, `${example.repoFile}: no marks`).toBe(0);
      } else {
        expect(charts.length, `${example.repoFile}: chart calls`).toBeGreaterThan(0);
        expect(marks, `${example.repoFile}: marks`).toBeGreaterThan(0);
      }
      expect([...codes].sort(), `${example.repoFile}: diagnostics reported`).toEqual(
        [...example.raises].sort(),
      );
    },
  );
});
