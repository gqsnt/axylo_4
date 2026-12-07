import type { ShellChartBase, ShellEvent } from "axylo/shell";
import type { AxyloFrameworkEvents } from "./index.js";

export const SHELL_EVENTS = ["focus", "select", "hover", "view", "diagnostic"] as const satisfies readonly ShellEvent[];

export function bindFrameworkEvents(
  chart: Pick<ShellChartBase<unknown, unknown>, "on">,
  getEvents: () => AxyloFrameworkEvents | undefined,
): () => void {
  const subscriptions = SHELL_EVENTS.map((event) =>
    chart.on(event, (detail) => getEvents()?.[event]?.(detail)),
  );

  let subscribed = true;
  return () => {
    if (!subscribed) return;
    subscribed = false;
    for (const unsubscribe of subscriptions) unsubscribe();
  };
}
