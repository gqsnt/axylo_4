import { bar } from "axylo";
import { annotations, interactive, legend } from "axylo/features/external-css";
import { bars as d } from "./_phase1-data";

bar(
  document.getElementById("chart")!,
  {
    label: "Customer satisfaction by team",
    categories: d.categories,
    series: [{ name: d.name, values: d.values }],
    yDomain: [0, 100],
    yAxis: { label: d.yTitle },
  },
  {
    features: [
      ...interactive(),
      legend(),
      annotations({ items: [{ kind: "line", axis: "y", value: 90, label: "Target" }] }),
    ],
  },
);
