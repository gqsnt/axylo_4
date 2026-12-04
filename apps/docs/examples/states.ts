import { line } from "axylo";

// Draws no marks on purpose. Query status and error wording belong to the application.
const loading = document.getElementById("loading")!;
loading.setAttribute("role", "status");
loading.textContent = "Loading orders…";
const failed = document.getElementById("failed")!;
failed.setAttribute("role", "alert");
failed.textContent = "The orders query timed out.";
const empty = document.getElementById("empty")!;
empty.textContent = "No orders this week.";

// Call this when a query completes. The host can return from an empty state to a chart.
function showOrders(values: readonly number[]) {
  const host = document.getElementById("custom")!;
  host.replaceChildren();
  if (values.length === 0) {
    host.textContent = "No refunds yet.";
    return;
  }
  return line(host, {
    label: "Refunds",
    data: {
      x: values.map((_, i) => i + 1),
      series: [{ name: "Refunds", values }],
    },
  });
}
showOrders([]);
