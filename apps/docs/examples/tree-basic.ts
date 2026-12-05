import { tree } from "axylo";

tree(document.getElementById("chart")!, {
  label: "Engineering organisation",
  orientation: "horizontal",
  data: {
    label: "CTO",
    children: [
      { label: "Platform", children: [{ label: "Infra", value: 6 }, { label: "Data", value: 5 }] },
      { label: "Product", children: [{ label: "Web", value: 8 }, { label: "Mobile", value: 4 }] },
      { label: "Security", value: 3 },
    ],
  },
});
