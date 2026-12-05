import { lollipop } from "axylo";

lollipop(document.getElementById("chart")!, {
  label: "Median page load by route (ms)",
  orientation: "horizontal",
  categories: ["Home", "Search", "Product", "Cart", "Checkout"],
  values: [820, 1340, 1110, 690, 1580],
});
