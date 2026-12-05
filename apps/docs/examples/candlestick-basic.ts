import { candlestick } from "axylo";

const day = 86_400_000;
const start = Date.UTC(2026, 2, 2);

candlestick(document.getElementById("chart")!, {
  label: "Share price, first week of March 2026",
  x: [0, 1, 2, 3, 4].map((i) => start + i * day),
  open: [101.2, 103.0, 102.4, 99.8, 100.5],
  high: [104.1, 104.6, 103.0, 101.9, 103.8],
  low: [100.6, 101.7, 98.9, 99.1, 100.2],
  close: [103.0, 102.4, 99.8, 100.5, 103.1],
  volume: [1.2e6, 9.8e5, 1.6e6, 1.1e6, 1.4e6],
});
