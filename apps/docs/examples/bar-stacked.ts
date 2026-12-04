import { bar } from "axylo";

const rows = [
  { quarter: "2025 Q1", new: 120, expansion: 45, churn: -60 },
  { quarter: "2025 Q2", new: 135, expansion: 52, churn: -48 },
  { quarter: "2025 Q3", new: 110, expansion: 61, churn: -75 },
  { quarter: "2025 Q4", new: 150, expansion: 58, churn: -52 },
];

bar(document.getElementById("chart")!, {
  label: "Revenue gains and losses by quarter",
  categories: rows.map((row) => row.quarter),
  series: [
    { name: "New", values: rows.map((row) => row.new) },
    { name: "Expansion", values: rows.map((row) => row.expansion) },
    { name: "Churn", values: rows.map((row) => row.churn) },
  ],
  mode: "stacked",
  yAxis: { label: "k USD" },
});
