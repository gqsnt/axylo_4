import { waterfall } from "axylo";

waterfall(document.getElementById("chart")!, {
  label: "Operating profit bridge, 2026",
  yAxis: { label: "k USD" },
  steps: [
    { label: "Revenue", value: 840 },
    { label: "Cost of sales", value: -310 },
    { label: "Gross profit", kind: "subtotal" },
    { label: "Marketing", value: -120 },
    { label: "Payroll", value: -260 },
    { label: "Grant", value: 40 },
    { label: "Operating profit", kind: "total" },
  ],
});
