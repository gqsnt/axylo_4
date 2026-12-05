import { dumbbell } from "axylo";

dumbbell(document.getElementById("chart")!, {
  label: "Weekly active users before and after redesign",
  startLabel: "Before",
  endLabel: "After",
  categories: ["Onboarding", "Reports", "Billing", "Settings"],
  start: [4200, 3100, 1800, 2600],
  end: [5300, 3600, 1700, 3400],
});
