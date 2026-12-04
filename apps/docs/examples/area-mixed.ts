import { area } from "axylo";
import { timeAxis } from "axylo/features/time";

const rows = [
  { week: "2026-03-02", sales: 9, refunds: 3, returns: -4, chargebacks: -1 },
  { week: "2026-03-09", sales: 10, refunds: 2, returns: -5, chargebacks: -2 },
  { week: "2026-03-16", sales: 8, refunds: 4, returns: -6, chargebacks: -1 },
  { week: "2026-03-23", sales: 11, refunds: 3, returns: -4, chargebacks: -3 },
];

area(document.getElementById("chart")!, {
  label: "Cash movements per week",
  data: {
    x: rows.map((row) => Date.parse(row.week)),
    series: [
      { name: "Sales", values: rows.map((row) => row.sales) },
      { name: "Refunds received", values: rows.map((row) => row.refunds) },
      { name: "Returns paid", values: rows.map((row) => row.returns) },
      { name: "Chargebacks", values: rows.map((row) => row.chargebacks) },
    ],
  },
  stacked: true,
  xAxis: timeAxis({ timeZone: "UTC" }),
  yAxis: { label: "k USD" },
});
