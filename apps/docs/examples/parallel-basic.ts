import { parallel } from "axylo";

parallel(document.getElementById("chart")!, {
  label: "Car models compared on four measures",
  names: ["Compact", "Saloon", "Estate", "SUV", "Roadster"],
  groups: ["Petrol", "Hybrid", "Diesel", "Hybrid", "Petrol"],
  dimensions: [
    { label: "Power (kW)", values: new Float64Array([66, 110, 96, 140, 180]) },
    { label: "Weight (kg)", values: new Float64Array([1050, 1420, 1510, 1890, 1240]) },
    { label: "Consumption (l/100 km)", values: new Float64Array([5.1, 4.3, 5.4, 6.2, 8.9]), invert: true },
    { label: "Price (k EUR)", values: new Float64Array([19, 34, 31, 46, 52]) },
  ],
});
