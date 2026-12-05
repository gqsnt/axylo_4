import { sunburst } from "axylo";

// Flat rows: `parent` names the id of the row each one belongs to.
sunburst(document.getElementById("chart")!, {
  label: "Bundle size by package",
  data: [
    { id: "app", label: "app" },
    { id: "ui", parent: "app", label: "ui" },
    { id: "ui/forms", parent: "ui", label: "forms", value: 38 },
    { id: "ui/tables", parent: "ui", label: "tables", value: 52 },
    { id: "data", parent: "app", label: "data" },
    { id: "data/cache", parent: "data", label: "cache", value: 24 },
    { id: "data/sync", parent: "data", label: "sync", value: 31 },
    { id: "vendor", parent: "app", label: "vendor", value: 96 },
  ],
});
