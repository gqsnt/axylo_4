import { line } from "axylo";

// Raises AX103 on purpose. Only numeric readings are accepted from this feed.
const raw = [10, 20, null, NaN, "40", undefined, 70];
const values = raw.map((v) => (typeof v === "number" ? v : NaN));

line(document.getElementById("chart")!, {
  label: "Daily readings",
  data: { x: [1, 2, 3, 4, 5, 6, 7], series: [{ name: "Reading", values }] },
});
