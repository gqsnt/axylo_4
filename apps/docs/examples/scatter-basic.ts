import { scatter } from "axylo";

const regions = ["eu-west", "us-east", "ap-south"];
const rows = Array.from({ length: 150 }, (_, i) => {
  const region = regions[i % 3]!;
  const size = 5 + ((i * 37) % 95);
  const ms = Math.round(40 + size * (1.2 + (i % 3) * 0.5) + 30 * Math.sin(i * 1.7));
  return { size, ms, region };
});

scatter(document.getElementById("chart")!, {
  label: "Latency by payload size",
  series: regions.map((name) => {
    const points = rows.filter((row) => row.region === name);
    return { name, x: points.map((p) => p.size), y: points.map((p) => p.ms) };
  }),
  xAxis: { label: "Payload (KB)" },
  yAxis: { label: "Latency (ms)" },
});
