import { line } from "axylo";
import { timeAxis } from "axylo/features/time";

// Supply localized series names, units and number/date formatters for the chart data.
const euros = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
line(document.getElementById("chart")!, {
  label: "Umsatz pro Tag",
  xAxis: timeAxis({ locale: "de-DE", timeZone: "UTC" }),
  yFormat: euros.format,
  data: {
    x: [2, 3, 4].map((d) => Date.UTC(2026, 2, d)),
    series: [{ name: "Umsatz", values: [3120, 3380, 3290] }],
  },
});
