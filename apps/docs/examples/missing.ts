import { line, bar } from "axylo";

// Raises AX103 on purpose. Include every day so the missing observations have positions.
const days = [1, 2, 3, 4, 5, 6, 7];
const records = new Map([
  [1, 12],
  [2, 0],
  [3, null],
  [5, 9],
  [6, 14],
  [7, 11],
]);
line(document.getElementById("gaps")!, {
  label: "Signups with gaps",
  data: {
    x: days,
    series: [{ name: "Signups", values: days.map((day) => records.get(day) ?? NaN) }],
  },
});
// Use zero only when the source confirms that a missing count means no events.
bar(document.getElementById("zeros")!, {
  label: "Signups assuming zero",
  x: days,
  series: [{ name: "Signups", values: days.map((day) => records.get(day) ?? 0) }],
});
