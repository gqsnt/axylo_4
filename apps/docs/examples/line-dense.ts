import { line } from "axylo";
import { timeAxis } from "axylo/features/time";

const n = 100_000;
const t = new Float64Array(n);
const load = new Float64Array(n);
const start = Date.UTC(2026, 2, 10, 0, 0, 0);
for (let i = 0; i < n; i++) {
  t[i] = start + i * 1000;
  load[i] = 40 + 10 * Math.sin(i / 3000) + ((i * 7919) % 13) / 2;
}
load[61_234] = 97;

line(document.getElementById("chart")!, {
  label: "CPU load, one reading per second",
  data: { x: t, series: [{ name: "Load", values: load }] },
  xAxis: timeAxis({ timeZone: "UTC" }),
  yFormat: (value) => value + "%",
});
