import { line } from "axylo";

// Fourteen daily totals at UTC midnight, 24 February to 9 March 2026, as epoch milliseconds.
const day = 86_400_000;
const start = Date.UTC(2026, 1, 24);
const x = Array.from({ length: 14 }, (_, i) => start + i * day);

line(document.getElementById("chart")!, {
  label: "Daily revenue by plan",
  title: "Revenue grew on both plans",
  subtitle: "Daily revenue, 24 February to 9 March 2026",
  source: "Source: billing export",
  time: { timeZone: "UTC" },
  unit: "$",
  data: {
    x,
    series: [
      { name: "Team", values: x.map((_, i) => 1_250_000 + i * 50_000) },
      { name: "Solo", values: x.map((_, i) => 400_000 + i * 25_000) },
    ],
  },
});
