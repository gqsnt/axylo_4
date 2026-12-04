import { line } from "axylo";
import { timeAxis } from "axylo/features/time";

const rows = [
  { week: "2026-03-16", tickets: 42 },
  { week: "2026-03-02", tickets: 51 },
  { week: "2026-03-23", tickets: 38 },
  { week: "2026-03-09", tickets: 47 },
];

line(document.getElementById("chart")!, {
  label: "Open tickets per week",
  xAxis: timeAxis({ timeZone: "UTC" }),
  data: {
    x: rows.map((row) => Date.parse(row.week)),
    series: [{ name: "Tickets", values: rows.map((row) => row.tickets) }],
  },
});
