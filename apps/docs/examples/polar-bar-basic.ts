import { polarBar } from "axylo";

polarBar(document.getElementById("chart")!, {
  label: "Wind direction frequency",
  mode: "rose",
  categories: ["N", "NE", "E", "SE", "S", "SW", "W", "NW"],
  values: [14, 9, 6, 8, 12, 21, 18, 12],
});
