import { bar } from "axylo";

// Raises AX103 on purpose. Partner integrations has no value for 2026.
const rows = [
  { area: "Account settings and profile", y2025: 42, y2026: 51 },
  { area: "Billing, invoices and refunds", y2025: 77, y2026: 64 },
  { area: "Partner integrations", y2025: 18, y2026: null },
  { area: "Data export and reporting", y2025: 35, y2026: 39 },
  { area: "Mobile app", y2025: 0, y2026: 12 },
];

bar(document.getElementById("chart")!, {
  label: "Support tickets by product area",
  categories: rows.map((row) => row.area),
  series: [
    { name: "2025", values: rows.map((row) => row.y2025) },
    { name: "2026", values: rows.map((row) => row.y2026 ?? NaN) },
  ],
  orientation: "horizontal",
});
