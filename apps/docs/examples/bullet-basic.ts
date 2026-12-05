import { bullet } from "axylo";

bullet(document.getElementById("chart")!, {
  label: "Quarterly targets",
  items: [
    { label: "Revenue", value: 270, target: 250, ranges: [150, 225, 300], unit: "k USD" },
    { label: "New customers", value: 1700, target: 2000, ranges: [1400, 2000, 2500] },
    { label: "Satisfaction", value: 4.4, target: 4.5, ranges: [3.5, 4.25, 5], max: 5 },
  ],
});
