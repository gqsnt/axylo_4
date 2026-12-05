import { cartesian } from "axylo";

const groups = [
  { label: "v1.8", values: [212, 230, 245, 251, 260, 274, 290, 330, 410] },
  { label: "v1.9", values: [180, 188, 195, 204, 210, 221, 236, 250, 298] },
];

cartesian(document.getElementById("chart")!, {
  label: "Request latency by release",
  yAxis: { unit: "ms" },
  layers: [
    { kind: "violin", name: "Distribution", groups },
    { kind: "boxplot", name: "Quartiles", groups },
  ],
});
