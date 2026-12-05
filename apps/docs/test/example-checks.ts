/**
 * What each runnable example must show, beyond the contract every chart is held to in
 * examples.browser.test.ts: how many charts it has, the accessible name its own `label` gives each, and,
 * where the example teaches one, a value from its data (read back from the keyboard reading, which the
 * shell writes to the figure's polite live region) or its interaction. Expected values are derived from the
 * example's source by hand, never from the library's output.
 *
 * A reading is compared by its series name and by the digits of its value, so the check holds whatever
 * number format (grouping, unit suffix, currency) the example gives the chart.
 */
import { expect } from "vitest";
import type { Page } from "playwright-core";

export interface Tools {
  page: Page;
  /** Focuses chart `index`'s stage, presses `keys`, returns the reading announced in its live region. */
  value(index: number, keys: string[]): Promise<string>;
  /** The figure's description: its generated summary. */
  desc(index: number): Promise<string>;
  /** The figure's accessible name. */
  name(index: number): Promise<string>;
  /** The legend's toggle buttons: their text and `aria-pressed`. */
  legend(index: number): Promise<{ label: string; pressed: string | null }[]>;
  /** Clicks the legend button with this text; returns its `aria-pressed` afterwards. */
  toggleLegend(index: number, label: string): Promise<string | null>;
  /** Moves the pointer across the stage until the hover readout shows; returns its text ('' if it never does). */
  hover(index: number): Promise<string>;
  /** The `d` of the `n`th series line of chart `index`: what is drawn, to tell a redraw from none. */
  path(index: number, n: number): Promise<string>;
  text(selector: string): Promise<string>;
  click(selector: string): Promise<void>;
  /** The computed stroke of the line of series `n` (its `data-series`) of chart `index`. */
  stroke(index: number, n: number): Promise<string>;
  /** Waits until `fn` (evaluated in the page) is truthy. */
  until(fn: string, timeout?: number): Promise<void>;
}

interface Check {
  /** Full charts: <figure class="axylo-figure">. */
  charts: number;
  /** Compact charts: a bare <svg class="axylo-compact" role="img">. */
  compact?: number;
  /** The accessible names, in any order; null when the name comes from a shared fixture. */
  names: string[] | null;
  run?: (t: Tools) => Promise<void>;
}

const one = (name: string, run?: Check["run"]): Check => ({ charts: 1, names: [name], run });
const digits = (text: string) => text.replace(/\D/g, "");

// The shell announces only when the reading focus moves, so each read goes to the other end first.
const FIRST = ["End", "Home"];
const LAST = ["Home", "End"];

/** A line reading is "<series>, <x>: <y>" (charts/line.ts): the series name leads, the value's digits follow. */
async function reads(
  t: Tools,
  index: number,
  keys: string[],
  series: string,
  value?: number,
): Promise<string> {
  const text = await t.value(index, keys);
  expect(text.startsWith(`${series}, `), `"${text}" reads series ${series}`).toBe(true);
  if (value !== undefined)
    expect(digits(text.slice(series.length)), `"${text}" reads ${value}`).toContain(String(value));
  return text;
}

export const checks: Record<string, Check> = {
  "first-chart-npm": one("Monthly visitors", async (t) => expect(await t.hover(0)).not.toBe("")),
  "first-chart-script": one("Monthly visitors"),
  "a11y-card": one("Checkout latency by region"),
  "area-incomplete": one("Weekly orders by platform"),
  "area-uneven": one("Orders by channel"),
  "area-mixed": one("Cash movements per week"),
  "area-stacked": one("Monthly sessions by channel"),
  "bar-horizontal": one("Support tickets by product area"),
  "bar-stacked": one("Revenue gains and losses by quarter"),
  "bar-target": one("Customer satisfaction by team"),
  "compact-dirty": { charts: 0, compact: 1, names: ["Error rate over 14 days, day six missing"] },
  "compact-tiles": {
    charts: 0,
    compact: 3,
    names: ["Sessions over 30 days", "Revenue over 30 days", "Errors over 30 days"],
  },
  "daily-sessions": one("Daily sessions"),
  "data-columns": one("Sessions by channel"),
  "data-long": one("Sessions by channel"),
  "data-wide": one("Sessions by channel"),
  dates: { charts: 2, names: ["Sessions in Los Angeles", "Sessions by UTC date"] },
  "diagnostics-listener": one("Daily readings", async (t) => {
    // The example's own sink lists what it receives: the NaN in the series is AX103, and nothing else is.
    const items = await t.page.locator("#log li").allTextContents();
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) expect(item.startsWith("AX103 · warning")).toBe(true);
    await reads(t, 0, FIRST, "Reading", 10);
  }),
  "donut-basic": one("Sessions by browser"),
  "donut-many": one("Orders by country"),
  "histogram-basic": one("Request latency"),
  lifecycle: one("Daily sessions", async (t) => {
    // Mounted and refreshed on one element: one chart, showing the three rows of the refresh.
    expect(await t.page.evaluate(() => document.querySelectorAll("#chart figure").length)).toBe(1);
    await reads(t, 0, LAST, "Sessions", 3290);
    await reads(t, 0, FIRST, "Sessions", 3120);
  }),
  "line-base": one("Queue depth by hour"),
  "line-defaults": one("Response time by service", async (t) => {
    // yFormat appends the unit; the first series leads.
    expect(await reads(t, 0, FIRST, "Checkout", 180)).toContain("180 ms");
    expect(await t.hover(0)).not.toBe("");
  }),
  "line-dense": one("CPU load, one reading per second"),
  "line-dirty": one("Daily readings", (t) => reads(t, 0, FIRST, "Reading", 10).then(() => {})),
  "line-editorial": one("Daily revenue by plan", async (t) => {
    expect(await t.text(".axylo-ed-title")).toBe("Revenue grew on both plans");
    expect(await t.text(".axylo-ed-source")).toBe("Source: billing export");
  }),
  "line-features": one("Response time by service", async (t) => {
    expect((await t.legend(0)).map((item) => [item.label.trim(), item.pressed])).toEqual([
      ["Checkout", "true"],
      ["Search", "true"],
    ]);
    expect(await t.toggleLegend(0, "Search")).toBe("false");
    expect((await t.legend(0)).map((item) => item.pressed)).toEqual(["true", "false"]);
    expect(await t.toggleLegend(0, "Search")).toBe("true");
    expect(await reads(t, 0, FIRST, "Checkout", 180)).toContain("180 ms");
    expect(await t.hover(0)).toMatch(/Checkout|Search/);
  }),
  "line-many-series": one("Weekly orders by region"),
  "line-time": one("Response time, 10 March (UTC)"),
  "messages-translated": one("Umsatz pro Tag", async (t) => {
    // de-DE currency: 3.120,00 €.
    expect(await reads(t, 0, FIRST, "Umsatz", 3120)).toContain("€");
  }),
  "migrate-stream": {
    charts: 1,
    names: null,
    run: async (t) => {
      // Appends every 250 ms: the line is redrawn without any input.
      const before = await t.path(0, 0);
      expect(before).not.toBe("");
      await t.until(
        `document.querySelector('svg.axylo-svg .axylo-line')?.getAttribute('d') !== ${JSON.stringify(before)}`,
      );
    },
  },
  "migrate-target": one("Customer satisfaction by team"),
  "migrate-trend": one("Daily sessions by channel"),
  missing: { charts: 2, names: ["Signups with gaps", "Signups assuming zero"] },
  "mixed-numbers": { charts: 2, names: ["Numeric values as received", "After decimal parsing"] },
  "motion-update": one("Support tickets by team, Q1 2026", async (t) => {
    await t.click("#next");
    await t.until(
      `document.querySelector('figure.axylo-figure')?.getAttribute('aria-label') === 'Support tickets by team, Q2 2026'`,
    );
  }),
  "numeric-strings": one("Orders per day"),
  "scatter-basic": one("Latency by payload size"),
  "scatter-missing-y": one("Latency by payload size"),
  "scatter-pixel-cull": one("Sensor readings"),
  "scatter-ties": one("Ease of use against overall rating"),
  "script-tag": one("Daily sessions"),
  states: {
    charts: 0,
    names: [],
    run: async (t) => {
      expect(await t.text("#loading")).toBe("Loading orders…");
      expect(await t.page.locator("#loading").getAttribute("role")).toBe("status");
      expect(await t.text("#failed")).toBe("The orders query timed out.");
      expect(await t.page.locator("#failed").getAttribute("role")).toBe("alert");
      expect(await t.text("#empty")).toBe("No orders this week.");
      expect(await t.text("#custom")).toBe("No refunds yet.");
    },
  },
  stream: one("Requests per second", async (t) => {
    // One point a second: the line is redrawn, until the page's own button pauses the feed.
    const before = await t.path(0, 0);
    expect(before).not.toBe("");
    await t.until(
      `document.querySelector('svg.axylo-svg .axylo-line')?.getAttribute('d') !== ${JSON.stringify(before)}`,
    );
    expect(await t.text("#pause")).toBe("Pause");
    await t.click("#pause");
    expect(await t.text("#pause")).toBe("Resume");
    await reads(t, 0, FIRST, "Requests/s");
  }),
  strict: one("Sessions", async (t) => {
    expect(await t.text("#result")).toBe("");
    await t.click("#bad");
    await t.until(`document.querySelector('#result').textContent !== ''`);
    expect((await t.text("#result")).startsWith("AX103 ")).toBe(true);
    // The rejected update leaves the previous data: the middle point is still 3,380, not a gap.
    await reads(t, 0, [...FIRST, "ArrowRight"], "Sessions", 3380);
    await reads(t, 0, LAST, "Sessions", 3290);
  }),
  "theme-colors": {
    charts: 2,
    names: ["Sessions by channel", "Campaign sessions"],
    run: async (t) => {
      // Referral is the third series of the first chart and the first of the second: --brand-referral on both.
      expect(await t.stroke(0, 2)).toBe("rgb(180, 83, 15)");
      expect(await t.stroke(1, 0)).toBe("rgb(180, 83, 15)");
      expect(await t.stroke(0, 0)).toBe("rgb(31, 111, 178)");
    },
  },
  "theme-tokens": one("Signups and churn", async (t) => {
    // --axylo-series-1 on the .brand ancestor, and its font, reach the chart.
    expect(await t.stroke(0, 0)).toBe("rgb(11, 110, 79)");
    expect(await t.stroke(0, 1)).toBe("rgb(200, 76, 9)");
    expect(
      await t.page.evaluate(
        () => getComputedStyle(document.querySelector("figure.axylo-figure")!).fontFamily,
      ),
    ).toContain("Georgia");
    await reads(t, 0, FIRST, "Signups", 156);
  }),
  "theme-toggle": one("Orders by region", async (t) => {
    const theme = () => t.page.evaluate(() => document.documentElement.dataset.theme);
    const ink = () =>
      t.page.evaluate(
        () =>
          getComputedStyle(document.querySelector("figure.axylo-figure svg.axylo-svg text")!).fill,
      );
    expect(await theme()).toBe("light");
    const before = await ink();
    await t.click("#theme");
    await t.until(`document.documentElement.dataset.theme === 'dark'`);
    await t.page.waitForTimeout(150);
    // The chart's text follows the page's own colour.
    expect(await ink()).not.toBe(before);
  }),
  unsorted: one("Open tickets per week"),
  units: { charts: 2, names: ["Checkout conversion", "Checkout latency"] },
  update: one("Orders", async (t) => {
    // The example's own formulas: orders for the week from day 2, then from day 9, then revenue for it.
    const orders = (day: number) => Math.round(180 + 25 * Math.sin(day));
    const revenue = (day: number) => Math.round(9000 + 1400 * Math.cos(day));
    await reads(t, 0, FIRST, "Orders", orders(2));
    await t.click("#next");
    await reads(t, 0, FIRST, "Orders", orders(9));
    await t.click("#metric");
    expect(await t.text("#metric")).toBe("Show orders");
    await t.until(
      `document.querySelector('figure.axylo-figure').getAttribute('aria-label') === 'Revenue (USD)'`,
    );
    await reads(t, 0, FIRST, "Revenue (USD)", revenue(9));
  }),
  "wide-keys": one("Sessions by channel", async (t) => {
    expect(await t.text("#picked")).toBe("Press Enter on a point, or click one.");
    // Enter selects the focused point: the select event carries the very reading that was announced.
    const reading = await reads(t, 0, [...FIRST, "Enter"], "Direct", 3120);
    expect(await t.text("#picked")).toBe(reading);
    expect(await t.stroke(0, 0)).toBe("rgb(31, 111, 178)");
    expect(await t.stroke(0, 1)).toBe("rgb(180, 83, 15)");
  }),
  zoom: one("Daily sessions in March", async (t) => {
    // The page's buttons drive chart.zoom: a narrower domain is another drawing, and reset restores the first.
    const all = await t.path(0, 0);
    expect(all).not.toBe("");
    await t.click("#last-week");
    await t.until(
      `document.querySelector('svg.axylo-svg .axylo-line').getAttribute('d') !== ${JSON.stringify(all)}`,
    );
    await t.click("#all");
    await t.until(
      `document.querySelector('svg.axylo-svg .axylo-line').getAttribute('d') === ${JSON.stringify(all)}`,
    );
  }),
  "zoom-linked": { charts: 2, names: ["Requests per five minutes", "Latency per five minutes"] },
  // Chart-family examples: the accessible name is the example's own `label`.
  "pie-basic": one("Active users by plan"),
  "bubble-basic": one("Markets by spend, conversion and revenue"),
  "candlestick-basic": one("Share price, first week of March 2026"),
  "waterfall-basic": one("Operating profit bridge, 2026"),
  "boxplot-basic": one("Response time by region (ms)"),
  "violin-basic": one("Session length by plan (minutes)"),
  "ridgeline-basic": one("Daily high temperature by month"),
  "horizon-basic": one("CPU load deviation by server"),
  "lollipop-basic": one("Median page load by route (ms)"),
  "dumbbell-basic": one("Weekly active users before and after redesign"),
  "slope-basic": one("Net promoter score by region, 2025 to 2026"),
  "cartesian-mixed": one("Orders and conversion rate, first half of 2026"),
  "cartesian-distribution": one("Request latency by release"),
  "heatmap-basic": one("Support tickets by weekday and hour"),
  "calendar-basic": one("Commits per day, first quarter of 2026"),
  "radar-basic": one("Laptop review scores"),
  "polar-bar-basic": one("Wind direction frequency"),
  "gauge-basic": one("Service availability this month"),
  "bullet-basic": one("Quarterly targets"),
  "funnel-basic": one("Checkout funnel, March 2026"),
  "treemap-basic": one("Cloud spend by service"),
  "sunburst-basic": one("Bundle size by package"),
  "tree-basic": one("Engineering organisation"),
  "sankey-basic": one("Visitor flow from source to outcome"),
  "chord-basic": one("Customers switching between providers"),
  "graph-basic": one("Service dependencies"),
  "parallel-basic": one("Car models compared on four measures"),
};
