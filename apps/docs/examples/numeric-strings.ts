import { bar } from "axylo";

const rows = [
  { day: "2026-03-02", orders: "182" },
  { day: "2026-03-03", orders: "205" },
  { day: "2026-03-04", orders: "199" },
  { day: "2026-03-05", orders: "231" },
];
const values = rows.map(({ orders }) => {
  const count = Number(orders);
  if (!/^\d+$/.test(orders) || !Number.isSafeInteger(count)) throw new Error("Invalid order count");
  return count;
});

bar(document.getElementById("chart")!, {
  label: "Orders per day",
  categories: rows.map((row) => row.day),
  series: [{ name: "Orders", values }],
});
