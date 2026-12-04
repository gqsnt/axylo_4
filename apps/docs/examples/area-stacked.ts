import { area } from "axylo";
import { timeAxis } from "axylo/features/time";

const channels = ["Direct", "Organic search", "Referral"];
const base = [42000, 27000, 6000];
const x = Array.from({ length: 12 }, (_, m) => Date.UTC(2025, m, 1));

area(document.getElementById("chart")!, {
  label: "Monthly sessions by channel",
  stacked: true,
  xAxis: timeAxis({ timeZone: "UTC" }),
  data: {
    x,
    series: channels.map((name, c) => ({
      name,
      values: x.map((_, m) => Math.round(base[c]! * (1 + 0.03 * m) + 3000 * Math.cos(m / 2 + c))),
    })),
  },
});
