import { donut } from "axylo";

const rows = [
  { browser: "Chrome", share: 46.2 },
  { browser: "Safari", share: 27.5 },
  { browser: "Edge", share: 14.1 },
  { browser: "Firefox", share: 8.9 },
  { browser: "Samsung Internet", share: 2.1 },
  { browser: "Other", share: 1.2 },
];

donut(document.getElementById("chart")!, {
  label: "Sessions by browser",
  data: rows.map((row) => ({ label: row.browser, value: row.share })),
});
