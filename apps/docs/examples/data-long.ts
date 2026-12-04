import { line } from "axylo";
import { timeAxis } from "axylo/features/time";

const rows = [
  { day: "2026-03-02", channel: "Direct", sessions: 3120 },
  { day: "2026-03-02", channel: "Referral", sessions: 410 },
  { day: "2026-03-03", channel: "Direct", sessions: 3380 },
  { day: "2026-03-03", channel: "Referral", sessions: 455 },
  { day: "2026-03-04", channel: "Direct", sessions: 3290 },
  { day: "2026-03-04", channel: "Referral", sessions: 390 },
  { day: "2026-03-05", channel: "Direct", sessions: 3510 },
  { day: "2026-03-05", channel: "Referral", sessions: 520 },
];
const days = [...new Set(rows.map((row) => row.day))].sort();
const channels = [...new Set(rows.map((row) => row.channel))];
const series = channels.map((name) => {
  const values = new Map(
    rows.filter((row) => row.channel === name).map((row) => [row.day, row.sessions]),
  );
  return { name, values: days.map((day) => values.get(day) ?? NaN) };
});

line(document.getElementById("chart")!, {
  label: "Sessions by channel",
  data: { x: days.map((day) => Date.parse(day)), series },
  xAxis: timeAxis({ timeZone: "UTC" }),
});
