import { violin } from "axylo";

violin(document.getElementById("chart")!, {
  label: "Session length by plan (minutes)",
  series: [
    { name: "Free", values: [2, 3, 3, 4, 5, 5, 6, 7, 8, 9, 11, 14] },
    { name: "Pro", values: [6, 8, 10, 12, 13, 14, 15, 16, 18, 21, 24, 30] },
    { name: "Team", values: [10, 14, 18, 20, 22, 23, 25, 27, 29, 33, 38, 45] },
  ],
});
