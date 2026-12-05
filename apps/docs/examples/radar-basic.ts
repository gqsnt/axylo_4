import { radar } from "axylo";

radar(document.getElementById("chart")!, {
  label: "Laptop review scores",
  axes: [
    { name: "Battery", max: 10 },
    { name: "Display", max: 10 },
    { name: "Keyboard", max: 10 },
    { name: "Weight", max: 10 },
    { name: "Price", max: 10 },
  ],
  series: [
    { name: "Model A", values: [8, 7, 9, 6, 5] },
    { name: "Model B", values: [6, 9, 7, 8, 7] },
  ],
});
