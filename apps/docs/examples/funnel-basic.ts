import { funnel } from "axylo";

funnel(document.getElementById("chart")!, {
  label: "Checkout funnel, March 2026",
  stages: [
    { name: "Visited product", value: 48200 },
    { name: "Added to cart", value: 12900 },
    { name: "Started checkout", value: 6400 },
    { name: "Paid", value: 4100 },
  ],
});
