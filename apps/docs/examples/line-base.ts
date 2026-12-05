import { line } from "axylo/charts/line-base";

// Link axylo/base.css on the page before mounting this chart. The complete axylo/style.css also works.
const hours = Array.from({ length: 24 }, (_, hour) => hour);

line(document.getElementById("chart")!, {
  label: "Queue depth by hour",
  data: {
    x: hours,
    series: [{ name: "Jobs waiting", values: hours.map((hour) => 40 + 5 * (hour % 6)) }],
  },
  xAxis: { label: "Hour (UTC)" },
  yAxis: { label: "Jobs" },
});
