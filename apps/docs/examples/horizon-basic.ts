import { horizon } from "axylo";

horizon(document.getElementById("chart")!, {
  label: "CPU load deviation by server",
  x: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  series: [
    { name: "web-1", values: [-4, -2, 1, 5, 9, 12, 8, 3, -1, -6, -9, -3] },
    { name: "web-2", values: [2, 4, 6, 3, -1, -5, -8, -4, 0, 3, 7, 10] },
    { name: "db-1", values: [0, -3, -6, -10, -7, -2, 2, 6, 11, 14, 9, 4] },
  ],
  bands: 3,
});
