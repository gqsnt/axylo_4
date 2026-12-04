import { line } from "axylo";
import { timeAxis } from "axylo/features/time";

const x = [24, 25, 26, 27, 28].map((day) => Date.UTC(2026, 1, day));
const data = { x, series: [{ name: "Sessions", values: [120, 135, 128, 150, 162] }] };
// The same midnight UTC falls on the previous calendar date in Los Angeles.
line(document.getElementById("instants")!, {
  label: "Sessions in Los Angeles",
  data,
  xAxis: timeAxis({ timeZone: "America/Los_Angeles" }),
});
line(document.getElementById("dates")!, {
  label: "Sessions by UTC date",
  data,
  xAxis: timeAxis({ timeZone: "UTC" }),
});
