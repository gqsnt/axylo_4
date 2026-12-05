import { pie } from "axylo";

const rows = [
  { plan: "Free", users: 5120 },
  { plan: "Team", users: 2380 },
  { plan: "Business", users: 940 },
  { plan: "Enterprise", users: 310 },
];

pie(document.getElementById("chart")!, {
  label: "Active users by plan",
  data: rows.map((row) => ({ label: row.plan, value: row.users })),
});
