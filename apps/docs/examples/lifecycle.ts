import { line, type LineOptions } from "axylo";
import { timeAxis } from "axylo/features/time";

interface Row {
  day: string;
  sessions: number;
}

function options(rows: readonly Row[]): LineOptions {
  return {
    label: "Daily sessions",
    xAxis: timeAxis({ timeZone: "UTC" }),
    data: {
      x: rows.map((row) => Date.parse(row.day)),
      series: [{ name: "Sessions", values: rows.map((row) => row.sessions) }],
    },
  };
}

export function mount(element: HTMLElement, rows: readonly Row[]) {
  const chart = line(element, options(rows));
  return {
    refresh(next: readonly Row[]) {
      chart.update(options(next));
    },
    unmount() {
      chart.destroy();
    },
  };
}

const rows = [
  { day: "2026-03-02", sessions: 3120 },
  { day: "2026-03-03", sessions: 3380 },
];
const view = mount(document.getElementById("chart")!, rows);
view.refresh([...rows, { day: "2026-03-04", sessions: 3290 }]);
window.addEventListener("pagehide", view.unmount, { once: true });
