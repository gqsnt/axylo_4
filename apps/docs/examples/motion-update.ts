import { bar } from "axylo/charts/bar";
import { animate } from "axylo/features/animate";

const quarters = [
  { name: "Q1 2026", teams: ["Search", "Checkout", "Billing"], tickets: [42, 77, 35] },
  { name: "Q2 2026", teams: ["Checkout", "Billing", "Exports"], tickets: [64, 51, 18] },
];
let shown = 0;
const options = () => {
  const quarter = quarters[shown]!;
  return {
    label: "Support tickets by team, " + quarter.name,
    categories: quarter.teams,
    series: [{ name: "Tickets", values: quarter.tickets }],
  };
};

const host = document.getElementById("chart")!;
// Bars grow from the zero line on entry. An update moves each bar that keeps its category.
const chart = bar(host, options(), { features: [animate()] });

const next = document.createElement("button");
next.type = "button";
next.id = "next";
next.textContent = "Show the other quarter";
next.addEventListener("click", () => {
  shown = 1 - shown;
  chart.update(options());
});
host.after(next);
