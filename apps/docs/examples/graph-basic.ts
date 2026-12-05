import { graph } from "axylo";

graph(document.getElementById("chart")!, {
  label: "Service dependencies",
  directed: true,
  layout: "force",
  nodes: [
    { id: "web", label: "Web", group: "edge" },
    { id: "api", label: "API", group: "core" },
    { id: "auth", label: "Auth", group: "core" },
    { id: "db", label: "Database", group: "storage" },
    { id: "queue", label: "Queue", group: "storage" },
  ],
  edges: [
    { source: "web", target: "api" },
    { source: "api", target: "auth" },
    { source: "api", target: "db", weight: 3 },
    { source: "api", target: "queue" },
    { source: "auth", target: "db" },
  ],
});
