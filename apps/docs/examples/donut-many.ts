import { donut } from "axylo";

// Raises AX121 on purpose. Nine positive values trigger grouping of the two smallest.
const rows = [
  { country: "United States", orders: 4210 },
  { country: "Germany", orders: 1830 },
  { country: "France", orders: 1290 },
  { country: "Japan", orders: 1120 },
  { country: "Brazil", orders: 760 },
  { country: "India", orders: 655 },
  { country: "Canada", orders: 610 },
  { country: "Spain", orders: 340 },
  { country: "Norway", orders: 120 },
  { country: "Iceland", orders: 0 },
  { country: "Malta", orders: null },
];

donut(document.getElementById("chart")!, {
  label: "Orders by country",
  data: rows.map((row) => ({ label: row.country, value: row.orders })),
});
