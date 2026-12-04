import { bar } from "axylo";
import { annotations, interactive, legend } from "axylo/features/external-css";

const rows = [
  { team: "Billing", satisfied: 94 },
  { team: "Customer Success & Onboarding", satisfied: 88 },
  { team: "Platform", satisfied: 97 },
  { team: "Mobile", satisfied: 82 },
  { team: "Data", satisfied: 91 },
  { team: "Security", satisfied: 85 },
  { team: "Sales Eng.", satisfied: 90 },
];

bar(
  document.getElementById("chart")!,
  {
    label: "Customer satisfaction by team",
    categories: rows.map((row) => row.team),
    series: [{ name: "Satisfied", values: rows.map((row) => row.satisfied) }],
    yDomain: [0, 100],
    yAxis: { format: (value) => value + "%" },
  },
  {
    features: [
      ...interactive(),
      legend(),
      annotations({ items: [{ kind: "line", axis: "y", value: 90, label: "Target" }] }),
    ],
  },
);
