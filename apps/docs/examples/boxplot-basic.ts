import { boxplot } from "axylo";

boxplot(document.getElementById("chart")!, {
  label: "Response time by region (ms)",
  series: [
    { name: "Europe", values: [182, 195, 201, 210, 214, 220, 231, 240, 262, 410] },
    { name: "Americas", values: [205, 218, 226, 233, 240, 251, 259, 270, 288, 302] },
    { name: "Asia", values: [240, 252, 265, 271, 280, 296, 305, 318, 330, 520] },
  ],
});
