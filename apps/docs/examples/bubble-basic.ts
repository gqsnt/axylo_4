import { bubble } from "axylo";

bubble(document.getElementById("chart")!, {
  label: "Markets by spend, conversion and revenue",
  xAxis: { label: "Ad spend (k USD)" },
  yAxis: { label: "Conversion", format: (value) => value + "%" },
  series: [
    {
      name: "Markets",
      labels: ["France", "Germany", "Japan", "Brazil", "Canada"],
      x: [42, 65, 30, 18, 25],
      y: [3.1, 2.4, 4.2, 1.8, 3.6],
      size: [120, 210, 160, 45, 70],
    },
  ],
});
