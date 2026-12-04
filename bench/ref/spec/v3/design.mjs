// uPlot requires consumer-supplied strokes. Keep the existing benchmark series colors.
export const UPLOT_STROKES = Object.freeze([
  "#3269c8",
  "#0c8875",
  "#be542d",
  "#8b53bb",
  "#a87812",
  "#2c8ca4",
  "#bf4a79",
  "#596a80",
]);
export const CHARTJS_PALETTE = Object.freeze([
  "#36a2eb",
  "#ff6384",
  "#ff9f40",
  "#ffcd56",
  "#4bc0c0",
  "#9966ff",
  "#c9cbcf",
]);
export const ECHARTS_PALETTE = Object.freeze([
  "#5070dd",
  "#b6d634",
  "#505372",
  "#ff994d",
  "#0ca8df",
  "#ffd10a",
  "#fb628b",
  "#785db0",
  "#3fbe95",
]);
export const CRAFTED_DESIGN = Object.freeze({
  surface: "#ffffff",
  ink: "#182431",
  axis: "#465667",
  muted: "#586779",
  grid: "#dce3e9",
  focus: "#174eb0",
  palette: Object.freeze([
    "#245bbb",
    "#087766",
    "#b04b28",
    "#7948a0",
    "#886015",
    "#176e89",
    "#ac406b",
    "#526377",
  ]),
  fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  axisFontSize: 12,
  cardFontSize: 13,
  lineWidth: 2,
  lineDots: false,
  guide: "snapped-x",
  tooltip: Object.freeze({ background: "#ffffff", borderColor: "#dce3e9", borderRadius: 8 }),
  legend: Object.freeze({ position: "bottom", align: "center" }),
  animation: false,
  transitionDuration: 0,
  feedback: "next-frame",
});

const peers = ["uplot", "chartjs", "echarts"];
const fourWay = (config) =>
  Object.fromEntries(
    ["axylo", ...peers, "null"].map((arm) => [arm, arm === "null" ? "default" : config]),
  );
export const lenses = {
  default: {
    recipes: fourWay("default"),
    entry: "shipped",
    update: "shipped",
    motionMismatch: false,
  },
  ...Object.fromEntries(
    peers.map((peer) => [
      "match-" + peer,
      {
        peer,
        recipes: { axylo: "match-" + peer, [peer]: "default" },
        entry: "immediate Axylo, shipped peer",
        update: "shipped peer",
        motionMismatch: peer !== "uplot",
      },
    ]),
  ),
  crafted: {
    recipes: fourWay("crafted"),
    entry: "immediate",
    update: "immediate",
    motionMismatch: false,
  },
};
for (const lens of Object.values(lenses)) {
  lens.motionPolicy = "2.A";
  lens.animatedByDesign = Object.keys(lens.recipes).filter(
    (arm) => ["chartjs", "echarts"].includes(arm) && lens.recipes[arm] === "default",
  );
  Object.freeze(lens.animatedByDesign);
  Object.freeze(lens.recipes);
  Object.freeze(lens);
}
Object.freeze(lenses);
