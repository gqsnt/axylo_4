import { line } from "axylo";
import { timeAxis } from "axylo/features/time";
import { trend as d } from "./_phase1-data";

// Raises AX103 on purpose. Referral has a seven-day outage.
line(document.getElementById("chart")!, {
  label: "Daily sessions by channel",
  data: {
    x: d.t,
    series: d.series.map((s) => ({ name: s.name, values: s.values.map((v) => v ?? NaN) })),
  },
  xAxis: timeAxis({ timeZone: "UTC" }),
  yAxis: { label: d.yTitle },
});
