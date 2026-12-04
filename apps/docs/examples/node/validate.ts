import { barDriver, type Diagnostic } from "axylo";

const rows = [
  { day: "2026-03-02", orders: "182" },
  { day: "2026-03-03", orders: "205" },
  { day: "2026-03-04", orders: "199" },
];
const diagnostics: Diagnostic[] = [];
const result = barDriver.prepare(
  {
    categories: rows.map((row) => row.day),
    series: [{ name: "Orders", values: rows.map((row) => Number(row.orders)) }],
  },
  { report: (diagnostic) => diagnostics.push(diagnostic) },
);

if (!result.ok || diagnostics.some((d) => d.severity !== "hint")) {
  throw new Error(diagnostics.map((d) => d.code + " " + (d.message ?? d.field ?? "")).join("\n"));
}
console.log(`Checked "Orders per day": ${diagnostics.length} diagnostics, none blocking.`);
