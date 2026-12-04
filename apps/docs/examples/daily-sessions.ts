import { line } from "axylo";
import { timeAxis } from "axylo/features/time";

// Raises AX103 on purpose. A missing count becomes a gap. The source supplies decimal count strings.
const rows = [
  { day: "2026-02-26T00:00:00Z", sessions: null }, // no data that day: sent as null, not left out
  { day: "2026-02-24T00:00:00Z", sessions: "3120" },
  { day: "2026-02-27T00:00:00Z", sessions: "3510" },
  { day: "2026-02-25T00:00:00Z", sessions: "3380" },
  { day: "2026-02-28T00:00:00Z", sessions: "3460" },
];

line(document.getElementById("chart")!, {
  label: "Daily sessions",
  data: {
    x: rows.map((row) => Date.parse(row.day)),
    series: [
      {
        name: "Sessions",
        values: rows.map((row) => (row.sessions === null ? NaN : Number(row.sessions))),
      },
    ],
  },
  xAxis: timeAxis({ timeZone: "UTC" }),
});
