import { cartesian } from "axylo";

const months = [1, 2, 3, 4, 5, 6];

cartesian(document.getElementById("chart")!, {
  label: "Orders and conversion rate, first half of 2026",
  xAxis: { label: "Month" },
  yAxis: { label: "Orders" },
  yRightAxis: { label: "Conversion", format: (value) => value + "%" },
  layers: [
    { kind: "bar", name: "Orders", x: months, y: [1200, 1350, 1280, 1490, 1610, 1720] },
    { kind: "line", name: "Conversion", yAxis: "right", x: months, y: [2.1, 2.3, 2.2, 2.6, 2.8, 2.9] },
  ],
});
