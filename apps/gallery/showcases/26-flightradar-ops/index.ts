import "./style.css";
import { bar, compact, gauge, line, stream } from "axylo";
import { interactive } from "axylo/features/interactive";
import { geoFlow, type GeoJSONFeatureCollection } from "@axylo/geo";
import { actionButton, disposer, el, fmt, type ShowcaseDefinition } from "../../shell/kit.ts";

const land: GeoJSONFeatureCollection = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      id: "eu",
      properties: { name: "Europe" },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [-10, 36],
            [-9, 43],
            [-2, 44],
            [-5, 48],
            [3, 51],
            [9, 54],
            [10, 58],
            [5, 62],
            [15, 69],
            [27, 71],
            [33, 66],
            [30, 60],
            [39, 56],
            [39, 43],
            [30, 42],
            [28, 38],
            [23, 36],
            [19, 41],
            [15, 38],
            [10, 44],
            [5, 43],
            [-1, 39],
            [-5, 36],
            [-10, 36],
          ],
        ],
      },
    },
    {
      type: "Feature",
      id: "uk",
      properties: { name: "Britain and Ireland" },
      geometry: {
        type: "MultiPolygon",
        coordinates: [
          [
            [
              [-6, 50],
              [-3, 51],
              [-5, 55],
              [-6, 58],
              [-3, 59],
              [0, 55],
              [2, 52],
              [-1, 50],
              [-6, 50],
            ],
          ],
          [
            [
              [-10, 52],
              [-8, 55],
              [-6, 55],
              [-6, 52],
              [-10, 51],
              [-10, 52],
            ],
          ],
        ],
      },
    },
    {
      type: "Feature",
      id: "af",
      properties: { name: "North Africa" },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [-15, 31],
            [-10, 35],
            [-5, 35],
            [0, 36],
            [10, 37],
            [11, 33],
            [20, 32],
            [30, 31],
            [34, 31],
            [38, 27],
            [-15, 27],
            [-15, 31],
          ],
        ],
      },
    },
    {
      type: "Feature",
      id: "is",
      properties: { name: "Iceland" },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [-24, 65],
            [-20, 66],
            [-14, 66],
            [-13, 64],
            [-20, 63],
            [-24, 65],
          ],
        ],
      },
    },
  ],
};

const hubs = [
  { code: "LHR", city: "London Heathrow", lon: -0.46, lat: 51.47, delay: 24 },
  { code: "AMS", city: "Amsterdam Schiphol", lon: 4.77, lat: 52.31, delay: 17 },
  { code: "CDG", city: "Paris Charles de Gaulle", lon: 2.55, lat: 49.01, delay: 21 },
  { code: "FRA", city: "Frankfurt", lon: 8.57, lat: 50.03, delay: 32 },
  { code: "MAD", city: "Madrid Barajas", lon: -3.57, lat: 40.47, delay: 11 },
  { code: "FCO", city: "Rome Fiumicino", lon: 12.24, lat: 41.8, delay: 13 },
  { code: "IST", city: "Istanbul", lon: 28.75, lat: 41.28, delay: 19 },
  { code: "ARN", city: "Stockholm Arlanda", lon: 17.92, lat: 59.65, delay: 9 },
  { code: "LIS", city: "Lisbon", lon: -9.13, lat: 38.77, delay: 16 },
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
const flows = corridors.map(([start, end, value]) => {
  const from = hubs[start]!;
  const to = hubs[end]!;
  return {
    from: from.code,
    to: to.code,
    fromName: from.city,
    toName: to.city,
    fromLon: from.lon,
    fromLat: from.lat,
    toLon: to.lon,
    toLat: to.lat,
    value,
    color: value >= 100 ? "#f59e0b" : "#58d8ee",
  };
});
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
                  el("span", "radar-source", "Schematic basemap • Sample traffic"),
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

        const mapOptions = {
          label: "European flight corridors",
          topology: land,
          flows,
          projection: "mercator" as const,
          baseFill: "#172d3d",
          baseStroke: "#547283",
          baseStrokeWidth: 0.9,
          padding: 28,
          widthRange: [1.5, 5.2] as const,
          strokeOpacity: 0.9,
          curvature: 0.24,
          valueLabel: "Flights",
        };
        const map = geoFlow(mapHost, mapOptions);
        cleanup.add(map);
        const syncCorridors = () => {
          const filtered = flows.filter(
            (item) =>
              selector.value === "all" ||
              (selector.value === "busy" ? item.value >= 100 : item.value < 100),
          );
          map.update({ ...mapOptions, flows: filtered });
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
