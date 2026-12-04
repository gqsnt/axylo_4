import { line } from "axylo";
import { timeAxis } from "axylo/features/time";
import { annotations, interactive, legend } from "axylo/features/external-css";

const start = Date.UTC(2026, 2, 10);
const x = Array.from({ length: 144 }, (_, i) => start + i * 600_000);
const series = ["Checkout", "Search"].map((name, s) => ({
  name,
  values: x.map((_, i) =>
    Math.round((s ? 180 : 320) + 60 * Math.sin(i / 12 + s) + (i >= 84 && i < 96 ? 400 : 0)),
  ),
}));

line(
  document.getElementById("chart")!,
  {
    label: "Response time, 10 March (UTC)",
    data: { x, series },
    xAxis: timeAxis({ timeZone: "UTC" }),
    yFormat: (value) => value + " ms",
  },
  {
    features: [
      ...interactive(),
      legend(),
      annotations({
        items: [
          { kind: "line", axis: "y", value: 500, label: "Objective" },
          { kind: "band", axis: "x", from: x[84]!, to: x[96]!, label: "Incident" },
        ],
      }),
    ],
  },
);
