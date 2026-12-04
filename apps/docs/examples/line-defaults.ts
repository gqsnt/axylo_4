import { line } from "axylo";

const data = {
  x: [1, 2, 3, 4],
  series: [
    { name: "Checkout", values: [180, 230, 215, 195] },
    { name: "Search", values: [120, 155, 140, 130] },
  ],
};

line(document.getElementById("chart")!, {
  label: "Response time by service",
  data,
  yFormat: (value) => value + " ms",
});
