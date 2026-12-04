import { histogram } from "axylo";

histogram(document.getElementById("chart")!, {
  label: "Request latency",
  values: new Float64Array([18, 24, 41, 49, 50, 63, 81, 112, 190, 250]),
  bins: 5,
  xAxis: { label: "Response time (ms)" },
});
