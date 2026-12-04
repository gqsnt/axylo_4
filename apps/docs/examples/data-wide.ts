import { line } from "axylo";
import { timeAxis } from "axylo/features/time";
import { fromRows } from "axylo/features/rows";

const rows = [
  { day: "2026-03-02", direct: 3120, referral: 410 },
  { day: "2026-03-03", direct: 3380, referral: 455 },
  { day: "2026-03-04", direct: 3290, referral: 390 },
  { day: "2026-03-05", direct: 3510, referral: 520 },
];
const numeric = rows.map((row) => ({ ...row, day: Date.parse(row.day) }));

line(document.getElementById("chart")!, {
  label: "Sessions by channel",
  data: fromRows(numeric, { x: "day", y: ["direct", "referral"] }),
  xAxis: timeAxis({ timeZone: "UTC" }),
});
