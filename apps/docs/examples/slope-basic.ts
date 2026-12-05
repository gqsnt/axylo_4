import { slope } from "axylo";

slope(document.getElementById("chart")!, {
  label: "Net promoter score by region, 2025 to 2026",
  columns: ["2025", "2026"],
  series: [
    { name: "Europe", values: [31, 42] },
    { name: "Americas", values: [38, 35] },
    { name: "Asia Pacific", values: [25, 33] },
  ],
});
