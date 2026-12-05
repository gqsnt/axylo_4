import { heatmap } from "axylo";

const days = ["Mon", "Tue", "Wed", "Thu", "Fri"];
const hours = ["09:00", "12:00", "15:00", "18:00"];

heatmap(document.getElementById("chart")!, {
  label: "Support tickets by weekday and hour",
  xLabels: hours,
  yLabels: days,
  // Row-major: one row per weekday, one column per hour.
  values: new Float64Array([
    12, 30, 22, 9,
    15, 28, 25, 11,
    14, 33, 27, 10,
    13, 26, 21, 8,
    10, 19, 15, 4,
  ]),
  showValues: true,
});
