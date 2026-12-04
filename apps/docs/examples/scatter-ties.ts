import { scatter } from "axylo";

const rows = [
  [4, 5],
  [4, 5],
  [4, 5],
  [5, 5],
  [3, 4],
  [4, 4],
  [4, 4],
  [2, 3],
  [5, 4],
  [5, 4],
  [1, 2],
  [3, 3],
  [3, 3],
  [3, 3],
  [2, 2],
  [5, 5],
].map(([ease, overall]) => ({ ease: ease!, overall: overall! }));

scatter(document.getElementById("chart")!, {
  label: "Ease of use against overall rating",
  series: [{ name: "Reviews", x: rows.map((p) => p.ease), y: rows.map((p) => p.overall) }],
  xAxis: { label: "Ease of use" },
  yAxis: { label: "Overall rating" },
});
