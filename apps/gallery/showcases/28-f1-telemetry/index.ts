import "./style.css";
import { bar, line, lollipop, parallel, zoom } from "axylo";
import { interactive } from "axylo/features/interactive";
import { syncCharts } from "axylo/sync";
import { actionButton, disposer, el, type ShowcaseDefinition } from "../../shell/kit.ts";

const drivers = [
  { code: "VER", name: "Max Verstappen", team: "Red Bull Racing", color: "#78a6ff", pace: 0 },
  { code: "NOR", name: "Lando Norris", team: "McLaren", color: "#ffac57", pace: 1 },
  { code: "LEC", name: "Charles Leclerc", team: "Ferrari", color: "#ff7478", pace: 2 },
] as const;
const distance = Float64Array.from({ length: 141 }, (_, i) => (i * 5891) / 140);
const sectors = [0, 49, 96, distance.length - 1] as const;
const corners = [
  [450, 138, 108],
  [740, 100, 74],
  [1460, 175, 128],
  [1900, 135, 95],
  [2520, 155, 116],
  [2850, 105, 92],
  [3340, 110, 125],
  [4050, 161, 95],
  [4790, 112, 90],
] as const;
const telemetry = drivers.map((driver) => {
  const x = distance;
  const speed = Float64Array.from(x, (metres) =>
    Math.round(
      326 -
        driver.pace * 1.4 +
        2.4 * Math.sin(metres / 175 + driver.pace) -
        corners.reduce((loss, [centre, braking, width], i) => {
          const offset =
            ((metres * 5112.8) / 5891 - centre - driver.pace * ((i % 3) - 1) * 2.7) / width;
          return (
            loss +
            (braking - driver.pace * Math.sin(i * 2 + 1) * 3.6) * Math.exp(-(offset * offset))
          );
        }, 0),
    ),
  );
  const elapsed = new Float64Array(x.length);
  for (let i = 1; i < x.length; i++)
    elapsed[i] = elapsed[i - 1]! + (3.6 * (x[i]! - x[i - 1]!)) / ((speed[i - 1]! + speed[i]!) / 2);
  const average = speed.reduce((sum, value) => sum + value, 0) / speed.length;
  const highSpeed =
    (speed.reduce((count, value) => count + Number(value >= 270), 0) * 100) / speed.length;
  const braking =
    (speed.reduce((count, value, i) => count + Number(i > 0 && speed[i - 1]! - value > 9), 0) *
      100) /
    speed.length;
  return {
    ...driver,
    speed,
    elapsed,
    average,
    highSpeed,
    braking,
    topSpeed: Math.max(...speed),
    lap: elapsed[elapsed.length - 1]!,
  };
});
const reference = telemetry[0]!;
const lapTime = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(3).padStart(6, "0")}`;
const metresLabel = (metres: number) => `${(metres / 1000).toFixed(1)} km`;
const signedMillis = (ms: number) => `${ms > 0 ? "+" : ""}${Math.round(ms)}`;

const showcase: ShowcaseDefinition = {
  id: "28",
  title: "Formula 1 — Lap Telemetry & Sector Deltas",
  lede: "Compare three drivers on a shared Silverstone qualifying distance trace.",
  pages: [
    {
      id: "overview",
      title: "Overview",
      summary: "Driver overlays, distance-linked traces, sector deltas, and telemetry channels.",
      render(ctx) {
        ctx.root.classList.add("sc-28");
        const cleanup = disposer();
        const speedHost = el("div", "f1-speed");
        const deltaHost = el("div", "f1-delta");
        const sectorHost = el("div", "f1-sector");
        const channelHost = el("div", "f1-channel");
        const peakHost = el("div", "f1-peak");
        const teamStrip = el("div", "f1-drivers");
        teamStrip.setAttribute("role", "group");
        teamStrip.setAttribute("aria-label", "Drivers shown");
        const selected = new Set(telemetry.map((driver) => driver.code));
        const driverButtons = telemetry.map((driver) => {
          const button = actionButton(
            driver.code,
            () => {
              if (selected.has(driver.code) && selected.size === 1) return;
              if (!selected.delete(driver.code)) selected.add(driver.code);
              update();
            },
            true,
          );
          button.classList.add(`f1-${driver.code.toLowerCase()}`);
          button.replaceChildren(
            el("span", "f1-driver-code", driver.code),
            el("span", "f1-driver-name", driver.name, el("small", "", driver.team)),
            el("strong", "f1-lap", lapTime(driver.lap)),
          );
          return button;
        });
        teamStrip.append(...driverButtons);
        const reset = actionButton("Reset zoom", () => speed.zoom.reset());
        const panel = (title: string, unit: string, host: HTMLElement) =>
          el(
            "section",
            "f1-panel",
            el("header", "f1-panel-head", el("h2", "", title), el("span", "", unit)),
            host,
          );

        ctx.root.append(
          el(
            "header",
            "f1-mast",
            el("strong", "f1-wordmark", "FORMULA 1"),
            el("span", "", "TIMING & TELEMETRY"),
            el("span", "f1-sample", "SIMULATED QUALIFYING"),
          ),
          el(
            "div",
            "f1-wrap",
            el(
              "header",
              "f1-race",
              el(
                "div",
                "",
                el("p", "f1-eyebrow", "BRITISH GRAND PRIX  /  SILVERSTONE"),
                el("h1", "", "Lap Telemetry"),
              ),
              el(
                "div",
                "f1-session",
                el("strong", "", "Q3"),
                el("span", "", "DISTANCE-ALIGNED RUNS"),
              ),
            ),
            teamStrip,
            el(
              "div",
              "f1-board",
              el(
                "section",
                "f1-traces",
                el(
                  "header",
                  "f1-panel-head",
                  el(
                    "div",
                    "",
                    el("h2", "", "Distance traces"),
                    el("p", "", "Hover one trace to follow the same distance in both."),
                  ),
                  reset,
                ),
                el("h3", "", "Speed · km/h"),
                speedHost,
                el("h3", "", "Cumulative lap-time delta · ms vs VER"),
                deltaHost,
              ),
              el(
                "aside",
                "f1-splits",
                panel("Sector deltas", "ms vs VER", sectorHost),
                panel("Peak speed", "km/h", peakHost),
              ),
            ),
            panel("Telemetry channel comparison", "PER DRIVER", channelHost),
          ),
        );
        const options = (xDomain?: readonly [number, number]) => {
          const rows = telemetry.filter((driver) => selected.has(driver.code));
          const xAxis = { format: metresLabel };
          const distanceOptions = { xAxis, ...(xDomain ? { xDomain } : {}) };
          return {
            speed: {
              ...distanceOptions,
              label: "Speed in kilometres per hour by lap distance",
              yDomain: [120, 350] as const,
              data: {
                x: distance,
                series: rows.map((d) => ({ name: d.code, color: d.color, values: d.speed })),
              },
            },
            delta: {
              ...distanceOptions,
              label: "Cumulative lap time difference from Verstappen in milliseconds",
              yAxis: { format: signedMillis },
              data: {
                x: distance,
                series: rows.map((d) => ({
                  name: d.code,
                  color: d.color,
                  values: Float64Array.from(
                    d.elapsed,
                    (time, i) => (time - reference.elapsed[i]!) * 1000,
                  ),
                })),
              },
            },
            sector: {
              label: "Sector time difference from Verstappen in milliseconds",
              yAxis: { format: signedMillis },
              data: {
                categories: ["S1", "S2", "S3"],
                series: rows.map((d) => ({
                  name: d.code,
                  color: d.color,
                  values: Float64Array.from(sectors.slice(1), (end, i) => {
                    const start = sectors[i]!;
                    return (
                      (d.elapsed[end]! -
                        d.elapsed[start]! -
                        (reference.elapsed[end]! - reference.elapsed[start]!)) *
                      1000
                    );
                  }),
                })),
              },
            },
            peak: {
              label: "Peak speed by driver in kilometres per hour",
              orientation: "horizontal" as const,
              yDomain: [0, 350] as const,
              data: {
                categories: rows.map((d) => d.code),
                series: [
                  { name: "Peak speed", color: "#78a6ff", values: rows.map((d) => d.topSpeed) },
                ],
              },
            },
            channels: {
              label: "Parallel comparison of four telemetry channels",
              names: rows.map((d) => d.code),
              groups: rows.map((d) => drivers.findIndex((driver) => driver.code === d.code)),
              dimensions: [
                {
                  label: "Avg speed",
                  values: rows.map((d) => d.average),
                  domain: [279, 285] as const,
                  format: (v: number) => `${v.toFixed(1)} km/h`,
                },
                {
                  label: "≥270 km/h",
                  values: rows.map((d) => d.highSpeed),
                  domain: [62, 70] as const,
                  format: (v: number) => `${v.toFixed(1)}%`,
                },
                {
                  label: "Braking samples",
                  values: rows.map((d) => d.braking),
                  domain: [25, 32] as const,
                  format: (v: number) => `${v.toFixed(1)}%`,
                },
                {
                  label: "Lap time",
                  values: rows.map((d) => d.lap),
                  domain: [77.5, 79] as const,
                  format: lapTime,
                },
              ],
            },
          };
        };
        const updateChannelColors = (groups: readonly number[]) => {
          for (let slot = 0; slot < drivers.length; slot++) {
            const index = groups[slot];
            const attribute = `data-team-${slot + 1}`;
            if (index === undefined) channelHost.removeAttribute(attribute);
            else channelHost.setAttribute(attribute, drivers[index]!.code);
          }
        };
        const initial = options();
        updateChannelColors(initial.channels.groups);
        const features = () => [...interactive(), zoom({ requireModifier: true })] as const;
        const speed = line(speedHost, initial.speed, { features: features() });
        const delta = line(deltaHost, initial.delta, { features: features() });
        const sector = bar(sectorHost, initial.sector);
        const peak = lollipop(peakHost, initial.peak);
        const channels = parallel(channelHost, initial.channels);
        for (const chart of [speed, delta, sector, peak, channels]) cleanup.add(chart);
        cleanup.add(syncCharts([speed, delta], { selection: false }));
        function update() {
          const next = options(speed.zoom.domain() ?? undefined);
          speed.update(next.speed);
          delta.update(next.delta);
          sector.update(next.sector);
          peak.update(next.peak);
          channels.update(next.channels);
          updateChannelColors(next.channels.groups);
          driverButtons.forEach((button, i) => {
            const active = selected.has(telemetry[i]!.code);
            button.setAttribute("aria-pressed", String(active));
            button.disabled = active && selected.size === 1;
          });
        }
        return cleanup.run;
      },
    },
  ],
};
export default showcase;
