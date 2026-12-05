import { treemap } from "axylo";

treemap(document.getElementById("chart")!, {
  label: "Cloud spend by service",
  data: {
    label: "All services",
    children: [
      { label: "Compute", children: [{ label: "VMs", value: 420 }, { label: "Functions", value: 85 }] },
      { label: "Storage", children: [{ label: "Objects", value: 160 }, { label: "Block", value: 95 }] },
      { label: "Network", value: 70 },
    ],
  },
});
