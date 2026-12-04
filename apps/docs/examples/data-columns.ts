import { line } from "axylo";
import { timeAxis } from "axylo/features/time";

const day = Float64Array.from([2, 3, 4, 5], (d) => Date.UTC(2026, 2, d));
const direct = new Float64Array([3120, 3380, 3290, 3510]);
const referral = new Float64Array([410, 455, 390, 520]);
// Axylo borrows the columns. Supply new columns when observations change.

line(document.getElementById("chart")!, {
  label: "Sessions by channel",
  data: {
    x: day,
    series: [
      { name: "Direct", values: direct },
      { name: "Referral", values: referral },
    ],
  },
  xAxis: timeAxis({ timeZone: "UTC" }),
});
