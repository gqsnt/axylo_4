import { chord } from "axylo";

chord(document.getElementById("chart")!, {
  label: "Customers switching between providers",
  labels: ["North", "East", "South", "West"],
  // Row i, column j: customers who moved from provider i to provider j.
  matrix: [
    [0, 120, 60, 40],
    [80, 0, 90, 30],
    [50, 70, 0, 110],
    [20, 40, 100, 0],
  ],
});
