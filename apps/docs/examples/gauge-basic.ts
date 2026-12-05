import { gauge } from "axylo";

gauge(document.getElementById("chart")!, {
  label: "Service availability this month",
  value: 99.62,
  min: 98,
  max: 100,
  target: 99.5,
  unit: "%",
  zones: [
    { from: 98, to: 99, label: "Breach" },
    { from: 99, to: 99.5, label: "At risk" },
    { from: 99.5, to: 100, label: "Healthy" },
  ],
});
