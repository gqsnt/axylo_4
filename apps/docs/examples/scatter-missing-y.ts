import { scatter } from "axylo";

// Raises AX103 on purpose. The timed-out request has no latency.
const rows = [
  { size: 12, ms: 84 },
  { size: 48, ms: null },
  { size: 30, ms: 131 },
  { size: 75, ms: 210 },
];

scatter(document.getElementById("chart")!, {
  label: "Latency by payload size",
  series: [{ name: "Requests", x: rows.map((p) => p.size), y: rows.map((p) => p.ms ?? NaN) }],
  xAxis: { label: "Payload (KB)" },
  yAxis: { label: "Latency (ms)" },
});
