import { line, stream, timeAxis } from "axylo";
import { stream as fixture } from "./_phase1-data";

const d = fixture();
const chart = line(
  document.getElementById("chart")!,
  {
    label: d.title,
    xAxis: timeAxis({ timeZone: "UTC" }),
    data: { x: d.t, series: [{ name: "Reading", values: d.y }] },
  },
  { features: [stream({ keep: 600 })] },
);
// The window starts empty: hand it the mounted points first, or the first append replaces them.
chart.stream.appendBatch(d.t, [d.y]);

const timer = setInterval(() => chart.stream.append(...d.next()), 250);
window.addEventListener(
  "pagehide",
  () => {
    clearInterval(timer);
    chart.destroy();
  },
  { once: true },
);
