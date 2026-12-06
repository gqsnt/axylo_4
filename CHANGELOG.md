# Changelog

<!-- Draft by Codex gpt-6.2-astra (observed, effort xhigh), checked by the coordinator against public.ts, the spec's registry (29 codes), bench/size-latest.json and the stability page. The version number and the release date are the owner's to set. -->

## [Unreleased]

### C26–C99 (through `f8e6035`)

The package versions stay at `0.0.0`. Ratios and byte deltas come from the campaign records named in each commit title and were not measured again for this entry. `scripts/size-caps.json` has not changed since C38 (`f2d228e`), so no size cap was raised from C39 to C99. The tracked receipt passes 72 of 72 rows.

#### Architecture and speed

- **Line and Cartesian.** `line-base` ranks 22× and draws 4.5× faster (C40). Hover on a one-million-point Cartesian chart uses a visible-window point grid, 469× faster (C56). `resize-12x-mixed` runs 1.42× faster with no Y passes (C97).
- **Dense marks.** Scatter and bubble resolve numeric sync keys by binary search, 16.5× and 10.5× (C49). Scatter gains an opaque single-path fast path (C83). Bubble with the default palette paints 3.7–4.6× faster with 1 DOM node in place of 5,000 (C94).
- **Hierarchy and relationships.** Treemap and sunburst lay out branches only, 6.2× and 2.5× (C36). Graph resizes 9.8× faster (C35), dense chord 59.4× (C38), Sankey at one million 3.23× (C42), parallel hover lookup 6.87× (C89).
- **Retained DOM.** Updates reuse nodes in the legend (C44), box plot and violin (C47), graph labels (C51), horizon and ridgeline lanes (C59), and the hierarchy charts (C60).
- **Memory.** Stream memory fell from 152 MB to 0 B in the C32 record. Scatter and Cartesian index memory fell 84.5% (C33). 1,000 charts share one observer (C39). Candlestick retains 28.1× less (C52) and flow sync 42× less (C58).
- **Statistics and startup.** Binned KDE is 4.5–7.2× faster on outlier and bimodal data (C80). A shared `Intl.DateTimeFormat` cache starts 1.71× faster (C43). Cold mounts read less layout: candlestick −25% to −35%, treemap 754 attribute reads down to 4 (C77).

#### Bundle minimalism and 0 B bare imports

- **Bare imports.** `import 'axylo/features/animate'` bundles to 0 B where it left 115 B with annotations ignored (C91). `@axylo/ssr` has no top-level side effects (C92). The packed tests bundle every `axylo` entry with `ignoreAnnotations: true`, and the receipt records 0 B for a bare import of each package.
- **Diets.** Hierarchy −610 B treemap and −608 B sunburst (C60), exponent-derived formatting −192 B (C55), packed-hex colours −130 B (C71), one typed mount path for 19 root constructors −100 B gzip (C73), a cross-chart pass of more than −450 B (C93), hover-canvas style cache −83 B (C96). Deltas are for all root exports unless a chart is named.
- **Receipt.** All root exports measure 119,591 B against a 119,616 B cap, `export { line }` 25,251 B against 25,280 B, `axylo/charts/line` 14,139 B against 14,144 B, and `axylo/charts/line-base` 7,237 B against 7,552 B, at gzip -9. The receipt was taken on a dirty tree at `23947af` (C98). [Size receipt](bench/size-latest.json)

#### Visual craft and accessibility

- **Contrast and modes.** Five WCAG fixes (C26), forced-colours and touch tooltips (C30), `light-dark()` heatmap ink (C31), a WCAG cue on waterfall (C32), violin median contrast (C42), and exact stacked-alpha contrast on horizon for WCAG 1.4.11 (C44).
- **Labels.** Slope labels dodge each other (C34), radar spokes wrap to two lines (C37), donut callouts and funnel labels stop overlapping (C38, C42), icicle labels truncate with an ellipsis (C45), crowded polar-bar labels thin out (C79), and gauge end labels keep clear of wide readouts (C78). Missing names no longer print `undefined` or `null` (C62, C65).
- **Axes.** Exponent-range ticks across 10 drivers (C50), float-noise and time-zone tick fixes (C46), `createTimeAxis` keeps every date on 2–13 day, DST and multi-month ranges (C84), and the right Y axis of a dual-axis chart fits its ticks (C95).
- **Legend and keyboard.** A side legend no longer crushes the plot on narrow viewports (C63). Legend visibility and focus isolation hold across polar bar and Cartesian (C95). The keyboard cursor stays valid when `update()` shrinks the data (C67, C68, C86). Zoom leaves horizontal wheel and trackpad scrolls to the page (C66).

#### DX, SSR, web components and export

- **Diagnostics.** A throw from draw, summary or table is reported as a named `AX199` (C39, C57). Mixed BigInt cells count as `AX103` gaps (C76). Line validates Date, string and BigInt x columns (C48), Sankey validates scalar options (C81), and `line-base` guards non-finite and BigInt `xAxis.ticks` (C99).
- **SSR.** Server IDs are namespaced (C39). Graph adopts server marks (C51) and keeps its labels through a positioned text `getBBox()` (C75). `hydrate` handles every server figure in document order (C88). Multi-underscore POSIX locales and quoted `url(#id)` references are handled (C90).
- **Web components.** `<axylo-chart>` validates the `size` property like its attributes (C64), runs a queued resize before an update (C69), and mounts again after document adoption (C88).
- **Export.** `toSvgString` and `exportSvg` accept the new public `SvgOptions { background?: string }`. A dark chart gets a backdrop by default, fragment IDs are deterministic and safe across tabs, and RTL direction and markers are baked in (C85). CSV output is hardened against spreadsheet formulas (C36), handles missing cells (C58) and uses 203 MiB less memory in the C45 record. `exportPng` falls back to its default scale when given `Infinity` (C42).
- **Features.** A brush drag in flight is cancelled by `chart.resize()` (C74). Sync unregister tokens follow membership (C87). `editorial()` no longer retains the caller's options or columns (C98).

### C24–C25

- **C24 performance (`b73397a`).** Batch dashboard layout reads and writes across charts, paint the default line hover overlay without layout reads, and speed up the dense SVG path for a million-point line.
- **C25 resize and streaming.** Stock line and area charts reuse sparse SVG paths on equal-height shrinks. The stream feature passes a contiguous view of its rolling columns to the native line driver. Line motion skips translated stream chunks.
- **C25 motion.** `animate()` adds keyed bubble and hierarchy updates, lollipop baseline entrances with fading dots, funnel stage motion, and bullet measure motion.
- **C25 documentation.** The root `line()` type accepts editorial options directly. Four runnable examples cover editorial line, line-base, dense scatter, and motion.

### C17–C23 (through `29d1851`)

The package versions stay at `0.0.0`. Performance ratios come from the campaign records named in each commit title.

- **Smallest line (C17–C18).** The experimental `axylo/charts/line-base` draws a line with axes, a summary, keyboard readings and a table. The C24 receipt measures this entry at 7,100 B at gzip -9 and 8,244 B (8.2 KB) with `axylo/base.css`. `axylo/base.css` shrank 24% to 1,147 B. Small charts batch their DOM writes (3.3–18.7× in the C18 record). The line releases its per-chart state on `dispose()`, and a mount with an explicit `size` skips resize observation.
- **Editorial defaults (C20).** The root `line` now ships compact ticks (`1.25M`, exact to twelve digits), calendar time whose axis and readings share one time zone, direct end-of-line labels, size buckets on the host and a `title` / `subtitle` / `source` frame. The code lives in `packages/axylo/src/features/editorial.ts` and adds 0 B to the lean entries.
- **Statistical and grid speed (C21).** Ridgeline and horizon 8×, calendar 21×, violin and box plot 2.7× in the C21 record, with bullet in the same harvest. Slot ink uses `light-dark()` pairs that meet WCAG 4.5:1 in both schemes (16 of 16 slots). A leak of about 18,000 retained strings is fixed.
- **Dense scatter and hydration (C22).** `pixelCull: true` on scatter merges the covered interiors of dense radius-3 clouds in SVG. A one-million-point scatter drew 4.7× faster in the C22 record. `@axylo/ssr/client` adopts the existing nodes in a matching server figure through `axylo/shell/adopt` (30 of 30 drivers). Zoom reads layout 23% less. Three bugs are fixed.
- **Motion (C23).** `animate()` gives bar, line and area, donut and pie, waterfall, gauge and Sankey bespoke entry and update motion. Updates are keyed, and an update during motion continues from where each mark is on screen. Heatmap, calendar, horizon, parallel coordinates, candlestick, scatter, box plot, violin and ridgeline paint at once (Tier 3).
- **Updates (C23).** A default `chart.update()` reads no layout.
- **Docs.** The site covers `line-base`, `pixelCull`, server adoption, editorial defaults and the motion policy across 45 pages and 82 examples.

### C11–C15 (through `a13b949`)

- **Size caps.** `scripts/size-caps.json` is the single source for size caps; 63/63 rows capped.
- **Styles.** New `axylo/base.css` (1,508 B gzip -9) cuts lean cold transfer by 6.96%. `showTable()` fetches once.
- **Non-line performance.** Parallel −80%, chord −66%, histogram −43%; sankey, tree and hierarchy reuse layout work.
- **Reuse and lifetime.** Zero-teardown reuse on all 7 remaining Cartesian charts, proven over 240 create/update cycles. Parallel axes get distinct ticks; annotations stagger to avoid collisions; charts set `touch-action`.
- **New charts.** Lean entries for `boxplot`, `violin`, `ridgeline` and `horizon`.
- **Docs and axes.** Docs cover 45 pages and 78 examples. Narrow charts thin X ticks. New `--axylo-axis-size` token.
- **Verification (handoff figures).** 103 unit test files / 1,544 tests, 564 dist tests, 34 Chrome CSP/axe tests, 145 Bench v3 tests.

Axylo’s first release is a framework-neutral, MIT-licensed TypeScript library for everyday charts in web apps and dashboards. It uses the underlying data for exact values, keyboard navigation and tables, and tells readers when values were omitted or changed. [Product specification](docs/02-product-spec.md)

### What’s included

- **Charts.** Line, area, bar, scatter and donut. Areas can be stacked. Bars can be grouped or stacked, horizontal or vertical. Line, area and bar also have a compact variant for sparklines and tiles, with just the marks, an accessible name and a text summary. [Public API](packages/axylo/src/index.ts)
- **Data and time.** Pass long rows (one row per x and series), wide rows (one field per series), or typed columns. Calendar dates stay the same in every time zone. Instants display in the chosen zone, defaulting to the viewer’s. Wall-clock times without an offset display as written. [Data guide](apps/docs/pages/data.md)
- **Updates and streaming.** `update()` changes data or options. `append()` adds rows and can limit how many distinct x values are kept. On a full chart, Pause freezes the view while rows continue to arrive. Streaming compact tiles need a page-level pause control. Full line, area, bar and scatter charts support zoom and pan along date, time and numeric x axes. [Updating, streaming and zoom](apps/docs/pages/updating.md)
- **Reading values.** Full charts provide an accessible name, a generated summary, arrow-key navigation and a paginated HTML table. Pointing shows a tooltip beside the mark. Smaller plots use a two-line readout below the plot. When even that strip cannot fit, pointing highlights the datum and its value remains available by keyboard and in the table. [Accessibility guide](apps/docs/pages/accessibility.md)
- **Diagnostics.** There are 29 stable codes covering errors, warnings and hints. Errors and warnings print once per code per page in every build. Hints print only in development. Data diagnostics identify the field and affected rows where applicable. `validate()` runs the input checks in Node. [Diagnostics](apps/docs/pages/diagnostics.md)
- **Theming and rendering.** Charts inherit the page’s font, text colour and light or dark scheme. CSS custom properties control styling, and `colors` can pin a colour to a series name. SVG is the sole mark renderer. The internal Canvas renderer and its switch were removed for 1.0. [Theming](apps/docs/pages/theming.md) · [Renderer decision](docs/decisions/0002-mark-renderer.md)
- **Package and size.** The unpublished `axylo` npm package includes ES modules, TypeScript declarations, a script-tag build and CSS, with no runtime dependencies. The packed production bundles, including styles, totalled **113.08 KiB gzipped** for all exports and **94.73 KiB** for line only. The targets are 116 KiB and 98 KiB, respectively. Removing Canvas marks, the switch and their styles saved 2,462 bytes and 1,628 bytes in matched builds. [Size measurements](bench/size-latest.json) · [Renderer decision](docs/decisions/0002-mark-renderer.md)

### Evidence

The release check is on hold under the owner’s performance stop rule. On the sealed SVG-only candidate, first render took **27.40 ms** against 10 ms. The create–destroy benchmark measured median heap growth of **1.169% and 1.168%** against the plan’s 1% limit. The other measured budgets were met, including compact charts at **70.74 ms and 68.38 ms** against 80 ms. [Performance results](bench/results/budgets-2026-11-21.md) · [First-render profiles](bench/results/p1-investigation-2026-11-22.md)

The acceptance matrix links each chart type to its evidence and gaps. The checked-in report gives static coverage. The local run records and the generated conformance page show verification for the revision actually run. [Matrix](acceptance/matrix.json) · [Acceptance report](acceptance/report.md) · [Verification status](STATUS.md)

Acceptance tests ran on Linux in Chrome and Playwright’s builds of Firefox and WebKit. Packed-package browser tests ran in Chrome. Safari itself, Edge, phones, Windows and macOS remain untested. The owner chose to omit screen-reader rehearsal. Automated checks cover structure, focus and text. Whole-page WCAG conformance and usability with a screen reader remain unverified. [Tested environments](apps/docs/pages/stability.md#supported-environments) · [Conformance](apps/docs/pages/conformance.md)

On candidate `1e93128`, Codex CLI and Claude Code each passed three uncoached attempts on four fixed line and bar tasks. After transcript re-audit, all **24 of 24** passed the reader checks in Chrome 158 on both inputs in the Los Angeles and Tokyo time zones. Docs-only access was requested and audited, without filesystem enforcement. The result covers those tasks and gives no estimate of general success or human usability. [Agent rehearsal](apps/docs/pages/stability.md#agent-rehearsal)

### Known limits

On narrow scatter charts, long x-axis end labels can wrap or rotate and the range can widen. Non-neighbouring series in compact bars can share a fill pattern. CSS scoped to the plot’s column can cause a small chart to omit a readout that would fit. [Full list of known limits](apps/docs/pages/stability.md#known-limits)

### Not in this release

Framework adapters for React, Vue and Svelte are planned for later. Category-axis zoom and two-axis scatter zoom are outside this release. Streaming is built in today. A separate opt-in streaming import is planned to reduce bundle size. [Getting started](apps/docs/pages/getting-started.md#using-axylo-in-a-framework) · [Product specification](docs/02-product-spec.md)

Other deferred work includes additional chart types, non-linear scales, a second y axis, annotations beyond reference lines and bands, linked charts, export and print styling, and server-side SVG. The plan also defers right-to-left layout mirroring, quarter and ISO-week periods, nested field paths, built-in translations, a custom element, plugin and custom-mark APIs, workers, WebGL, WebGPU and Rust. [Deferred scope](docs/03-plan-typescript-release.md#6-what-waits-until-after-10)
