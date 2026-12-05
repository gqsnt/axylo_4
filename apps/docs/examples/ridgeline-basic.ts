import { ridgeline } from "axylo";

ridgeline(document.getElementById("chart")!, {
  label: "Daily high temperature by month",
  series: [
    { name: "January", values: [1, 2, 3, 3, 4, 5, 5, 6, 7, 8] },
    { name: "April", values: [9, 11, 12, 13, 14, 14, 15, 16, 18, 19] },
    { name: "July", values: [22, 24, 25, 26, 27, 27, 28, 29, 31, 33] },
    { name: "October", values: [10, 12, 13, 14, 15, 15, 16, 17, 18, 20] },
  ],
});
