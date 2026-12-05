import { scatter } from "axylo";

// Raises AX133 on purpose. The hint reports a cloud above 50,000 points, the size pixelCull is for.
// 60,000 readings in typed columns. The golden-angle spiral fills a disc, so most points overlap a neighbour.
const count = 60_000;
const x = new Float64Array(count);
const y = new Float64Array(count);
for (let i = 0; i < count; i++) {
  const turn = i * 2.399963;
  const reach = 48 * Math.sqrt(i / count);
  x[i] = 50 + reach * Math.cos(turn);
  y[i] = 50 + reach * Math.sin(turn);
}

scatter(document.getElementById("chart")!, {
  label: "Sensor readings",
  // pixelCull needs an opaque hex fill and radius 3. This blue keeps 3:1 against light and dark pages.
  series: [{ name: "Readings", x, y, color: "#3b82f6", radius: 3, opacity: 1 }],
  xDomain: [0, 100],
  yDomain: [0, 100],
  pixelCull: true,
});
