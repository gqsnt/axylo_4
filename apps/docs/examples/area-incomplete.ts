import { area } from "axylo";
import { timeAxis } from "axylo/features/time";

// Raises AX103 on purpose. The missing Mobile value marks an incomplete stack.
const rows = [
  { week: "2026-03-02", web: 410, mobile: 220 },
  { week: "2026-03-09", web: 430, mobile: 240 },
  { week: "2026-03-16", web: 455, mobile: null },
  { week: "2026-03-23", web: 470, mobile: 260 },
  { week: "2026-03-30", web: 480, mobile: 275 },
];

area(document.getElementById("chart")!, {
  label: "Weekly orders by platform",
  data: {
    x: rows.map((row) => Date.parse(row.week)),
    series: [
      { name: "Web", values: rows.map((row) => row.web) },
      { name: "Mobile", values: rows.map((row) => row.mobile ?? NaN) },
    ],
  },
  stacked: true,
  xAxis: timeAxis({ timeZone: "UTC" }),
  yAxis: { label: "Orders" },
});
