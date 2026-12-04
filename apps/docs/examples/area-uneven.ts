import { area } from "axylo";
import { timeAxis } from "axylo/features/time";

// Raises AX103 on purpose. Only Mondays have a call-centre observation.
const days = Array.from({ length: 14 }, (_, i) => Date.UTC(2026, 2, i + 2));
const weekly = new Map([
  [days[0]!, 300],
  [days[7]!, 280],
]);

area(document.getElementById("chart")!, {
  label: "Orders by channel",
  data: {
    x: days,
    series: [
      { name: "Web", values: days.map((_, i) => 120 + 5 * i) },
      { name: "Call centre", values: days.map((day) => weekly.get(day) ?? NaN) },
    ],
  },
  stacked: true,
  xAxis: timeAxis({ timeZone: "UTC" }),
});
