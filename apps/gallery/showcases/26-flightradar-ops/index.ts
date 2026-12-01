import "./style.css";
import { bar, compact, gauge, line, sankey, stream } from "axylo";
import { interactive } from "axylo/features/interactive";
import { actionButton, disposer, el, fmt, type ShowcaseDefinition } from "../../shell/kit.ts";

const hubs = [
  { code: "LHR", city: "London Heathrow", delay: 24 },
  { code: "AMS", city: "Amsterdam Schiphol", delay: 17 },
  { code: "CDG", city: "Paris Charles de Gaulle", delay: 21 },
  { code: "FRA", city: "Frankfurt", delay: 32 },
  { code: "MAD", city: "Madrid Barajas", delay: 11 },
  { code: "FCO", city: "Rome Fiumicino", delay: 13 },
  { code: "IST", city: "Istanbul", delay: 19 },
  { code: "ARN", city: "Stockholm Arlanda", delay: 9 },
  { code: "LIS", city: "Lisbon", delay: 16 },
];
const corridors = [
  [0, 6, 148],
  [0, 4, 97],
  [0, 7, 85],
  [1, 6, 111],
  [1, 8, 64],
  [2, 5, 92],
  [2, 7, 61],
  [2, 4, 118],
  [3, 5, 129],
  [3, 7, 104],
  [3, 8, 76],
  [5, 6, 89],
] as const;
// Origin and destination are separate columns (a hub can be both), so the Sankey reads strictly left to right.
const flows = corridors.map(([start, end, value]) => ({
  source: `dep-${hubs[start]!.code}`,
  target: `arr-${hubs[end]!.code}`,
  value,
  color: value >= 100 ? "#f59e0b" : "#58d8ee",
}));
const corridorNodes = (links: readonly (typeof flows)[number][]) => {
  const ids = new Set(links.flatMap((link) => [link.source, link.target]));
  return hubs.flatMap((hub) =>
    (["dep", "arr"] as const)
      .map((side) => `${side}-${hub.code}`)
      .filter((id) => ids.has(id))
      .map((id) => ({ id, label: `${hub.code} · ${hub.city}`, color: id.startsWith("dep") ? "#58d8ee" : "#8fb3c4" })),
  );
};
const departuresAt = (hour: number) =>
  Math.round(
    58 +
      104 * Math.exp(-((((hour % 24) - 8) / 3.2) ** 2)) +
      136 * Math.exp(-((((hour % 24) - 17) / 4.2) ** 2)) +
      10 * Math.sin(hour * 2.1),
  );
const hourLabel = (hour: number) => `${String(Math.round(hour) % 24).padStart(2, "0")}:00`;

const showcase: ShowcaseDefinition = {
  id: "26",
  title: "Flightradar24 — Air Traffic Operations",
  lede: "A regional flight operations console with a replayable day of departures.",
  pages: [
    {
      id: "overview",
      title: "Overview",
      summary: "European flight corridors, hourly departures, and airport performance.",
      render(ctx) {
        const cleanup = disposer();
        ctx.root.classList.add("sc-26");
        const mapHost = el("div", "radar-map");
        const gaugeHost = el("div", "radar-gauge");
        const delayHost = el("div", "radar-delays");
        const departureHost = el("div", "radar-departures");
        const sparkHost = el("div", "radar-spark");
        const status = el("span", "radar-timestamp", "01 JUN 2026 · 23:00 UTC");
        const selector = el("select", "radar-select");
        for (const [value, label] of [
          ["all", "All corridors"],
          ["busy", "100+ flights"],
          ["regional", "Under 100 flights"],
        ] as const) {
          const option = el("option", "", label);
          option.value = value;
          selector.append(option);
        }
        const corridorCount = el("span", "radar-count", `${flows.length} CORRIDORS`);
        const latest = el("strong", "radar-number", fmt.int.format(departuresAt(23)));
        let replay = 23;
        const advance = actionButton("Advance one hour", () => {
          replay++;
          const value = departuresAt(replay);
          departures.stream.append(replay, value);
          spark.update({
            values: Float64Array.from({ length: 10 }, (_, i) => departuresAt(replay - 9 + i)),
            color: "#58d8ee",
            label: "Recent departures",
          });
          latest.textContent = fmt.int.format(value);
          const date = new Date(Date.UTC(2026, 5, 1, replay));
          status.textContent = `${date.toISOString().slice(0, 10)} · ${hourLabel(replay)} UTC`;
        });
        const stat = (label: string, value: string) =>
          el("div", "radar-stat", el("dt", "", label), el("dd", "", value));

        ctx.root.append(
          el(
            "header",
            "radar-mast",
            el(
              "div",
              "radar-brand",
              el("span", "radar-mark", "✈"),
              "Flightradar",
              el("b", "", "24"),
            ),
            el("span", "radar-mast-divider", "OPERATIONS NETWORK"),
            el("span", "radar-feed", "●  OFFLINE REPLAY"),
          ),
          el(
            "div",
            "radar-content",
            el(
              "header",
              "radar-heading",
              el(
                "div",
                "",
                el("p", "radar-kicker", "EUROPEAN AIRSPACE"),
                el("h1", "", "Air Traffic Operations"),
              ),
              el("div", "radar-clock", status, advance),
            ),
            el(
              "dl",
              "radar-metrics",
              stat(
                "Flights across all corridors",
                fmt.int.format(flows.reduce((sum, item) => sum + item.value, 0)),
              ),
              stat("Hubs monitored", String(hubs.length).padStart(2, "0")),
              stat("Busiest corridor", "LHR → IST"),
              el(
                "div",
                "radar-stat",
                el("dt", "", "Latest hourly departures"),
                el("dd", "", latest, sparkHost),
              ),
            ),
            el(
              "div",
              "radar-console",
              el(
                "section",
                "radar-scope",
                el(
                  "header",
                  "radar-module",
                  el("div", "", el("h2", "", "Flight corridors"), corridorCount),
                  el("label", "radar-filter", el("span", "", "Traffic volume"), selector),
                ),
                mapHost,
                el(
                  "footer",
                  "radar-map-key",
                  el("span", "radar-heavy", "━  100+ flights"),
                  el("span", "radar-light", "━  Under 100 flights"),
                  el("span", "radar-source", "Origin hub → destination hub • Sample traffic"),
                ),
              ),
              el(
                "aside",
                "radar-monitor",
                el(
                  "section",
                  "",
                  el("header", "radar-module", el("h2", "", "On-time performance")),
                  gaugeHost,
                  el("p", "radar-note", "Departures within 15 min · Target 85%"),
                ),
                el(
                  "section",
                  "",
                  el("header", "radar-module", el("h2", "", "Hub delays"), el("span", "", "MIN")),
                  delayHost,
                ),
              ),
            ),
            el(
              "section",
              "radar-timeline",
              el(
                "header",
                "radar-module",
                el(
                  "div",
                  "",
                  el("h2", "", "Hourly departures"),
                  el("p", "radar-note", "Rolling 24 hours · UTC"),
                ),
              ),
              departureHost,
            ),
          ),
        );

        const mapOptions = (links: readonly (typeof flows)[number][]) => ({
          label: "Top European flight corridors, origin hub to destination hub (flights)",
          nodes: corridorNodes(links),
          links,
          nodeWidth: 12,
          nodePadding: 10,
        });
        const map = sankey(mapHost, mapOptions(flows));
        cleanup.add(map);
        const syncCorridors = () => {
          const filtered = flows.filter(
            (item) =>
              selector.value === "all" ||
              (selector.value === "busy" ? item.value >= 100 : item.value < 100),
          );
          map.update(mapOptions(filtered));
          corridorCount.textContent = `${filtered.length} CORRIDORS`;
        };
        selector.addEventListener("change", syncCorridors);
        cleanup.add(() => selector.removeEventListener("change", syncCorridors));

        cleanup.add(
          gauge(gaugeHost, {
            label: "On-time departures",
            min: 0,
            max: 100,
            value: 83.6,
            target: 85,
            unit: "%",
            zones: [
              { from: 0, to: 70, color: "#cf706d" },
              { from: 70, to: 85, color: "#f59e0b" },
              { from: 85, to: 100, color: "#58d8ee" },
            ],
          }),
        );
        const delayed = [...hubs].sort((a, b) => b.delay - a.delay).slice(0, 5);
        cleanup.add(
          bar(delayHost, {
            label: "Average hub delay in minutes",
            orientation: "horizontal",
            data: {
              categories: delayed.map((hub) => hub.code),
              series: [
                {
                  name: "Average delay",
                  values: delayed.map((hub) => hub.delay),
                  color: "#f59e0b",
                },
              ],
            },
          }),
        );
        const departures = line(
          departureHost,
          {
            label: "Hourly departures",
            xAxis: { format: hourLabel },
            data: {
              x: Float64Array.from({ length: 24 }, (_, i) => i),
              series: [
                {
                  name: "Departures",
                  values: Float64Array.from({ length: 24 }, (_, i) => departuresAt(i)),
                  color: "#58d8ee",
                },
              ],
            },
          },
          { features: [...interactive(), stream({ keep: 24 })] },
        );
        cleanup.add(departures);
        const spark = compact(sparkHost, {
          values: Float64Array.from({ length: 10 }, (_, i) => departuresAt(14 + i)),
          color: "#58d8ee",
          label: "Recent departures",
        });
        cleanup.add(spark);
        return cleanup.run;
      },
    },
  ],
};
export default showcase;
