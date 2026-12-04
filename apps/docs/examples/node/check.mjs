import { lineDriver } from "axylo";

// Check incoming data before mounting. A missing reading is a gap and raises AX103.
const values = [182, 205, NaN, 231, 210];
const result = lineDriver.prepare({
  data: { x: [2, 3, 4, 5, 6], series: [{ name: "Orders", values }] },
}, {
  report(d) { console.log(d.code, d.severity, d.message ?? d.field); },
});
if (!result.ok) throw new Error("Review the chart data.");
