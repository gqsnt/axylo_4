import { sankey } from "axylo";

sankey(document.getElementById("chart")!, {
  label: "Visitor flow from source to outcome",
  links: [
    { source: "Search", target: "Landing", value: 5200 },
    { source: "Social", target: "Landing", value: 1800 },
    { source: "Email", target: "Pricing", value: 900 },
    { source: "Landing", target: "Pricing", value: 3100 },
    { source: "Landing", target: "Left", value: 3900 },
    { source: "Pricing", target: "Signed up", value: 1600 },
    { source: "Pricing", target: "Left", value: 2400 },
  ],
});
