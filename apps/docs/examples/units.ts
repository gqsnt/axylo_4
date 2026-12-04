import { line } from "axylo";
import { timeAxis } from "axylo/features/time";

const months = [0, 1, 2, 3].map((m) => Date.UTC(2026, m, 1));
const percent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });
line(document.getElementById("ratio")!, {
  label: "Checkout conversion",
  xAxis: timeAxis({ timeZone: "UTC" }),
  yFormat: percent.format,
  data: { x: months, series: [{ name: "Conversion", values: [0.031, 0.034, 0.029, 0.038] }] },
});
line(document.getElementById("latency")!, {
  label: "Checkout latency",
  xAxis: timeAxis({ timeZone: "UTC" }),
  yFormat: (v) => v + " ms",
  data: { x: months, series: [{ name: "p95", values: [412, 388, 455, 1210] }] },
});
