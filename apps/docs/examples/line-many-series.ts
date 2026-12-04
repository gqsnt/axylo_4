import { line } from "axylo";

const regions = [
  "North",
  "South",
  "East",
  "West",
  "Central",
  "Coast",
  "Hills",
  "Plains",
  "Lakes",
  "Islands",
  "Valley",
  "Delta",
];
const weeks = [10, 11, 12, 13, 14, 15, 16, 17];

line(document.getElementById("chart")!, {
  label: "Weekly orders by region",
  data: {
    x: weeks,
    series: regions.map((name, r) => ({
      name,
      dash: r < 8 ? "" : "5 3",
      values: weeks.map((w) => 100 + r * 12 + Math.round(10 * Math.sin(w + r))),
    })),
  },
});
