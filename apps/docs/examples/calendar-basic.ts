import { calendar } from "axylo";

const entries = Array.from({ length: 90 }, (_, i) => {
  const date = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
  return { date, value: (i * 7) % 11 };
});

calendar(document.getElementById("chart")!, {
  label: "Commits per day, first quarter of 2026",
  weekStart: 1,
  entries,
});
