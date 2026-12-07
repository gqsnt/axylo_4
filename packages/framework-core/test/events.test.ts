import { expect, test, vi } from "vitest";
import type { ShellEvent } from "axylo/shell";
import { bindFrameworkEvents, SHELL_EVENTS } from "../src/events.js";
import type { AxyloFrameworkEvents } from "../src/index.js";

function createChart() {
  const listeners = new Map<ShellEvent, (detail: unknown) => void>();
  const removeListener = vi.fn((event: ShellEvent) => listeners.delete(event));
  const on = vi.fn((event: ShellEvent, listener: (detail: unknown) => void) => {
    listeners.set(event, listener);
    return () => {
      removeListener(event);
    };
  });
  return { on, listeners, removeListener };
}

test("dispatches to updated callbacks with one subscription per framework event", () => {
  const chart = createChart();
  const first = vi.fn();
  const latest = vi.fn();
  let events: AxyloFrameworkEvents = { focus: first };
  bindFrameworkEvents(chart, () => events);

  chart.listeners.get("focus")?.({ index: 1 });
  events = { focus: latest };
  chart.listeners.get("focus")?.({ index: 2 });

  expect(SHELL_EVENTS).toEqual(["focus", "select", "hover", "view", "diagnostic"]);
  expect(chart.on.mock.calls.map(([event]) => event)).toEqual(SHELL_EVENTS);
  expect(first.mock.calls).toEqual([[{ index: 1 }]]);
  expect(latest.mock.calls).toEqual([[{ index: 2 }]]);
});

test("ignores undefined events and missing or undefined callbacks", () => {
  const chart = createChart();
  const focus = vi.fn();
  let events: AxyloFrameworkEvents | undefined = { focus };
  bindFrameworkEvents(chart, () => events);

  chart.listeners.get("focus")?.(1);
  events = undefined;
  chart.listeners.get("focus")?.(2);
  events = {};
  chart.listeners.get("focus")?.(3);
  events = { focus: undefined };
  chart.listeners.get("focus")?.(4);

  expect(focus.mock.calls).toEqual([[1]]);
});

test("unsubscribes every listener once", () => {
  const chart = createChart();
  const unsubscribe = bindFrameworkEvents(chart, () => undefined);

  unsubscribe();
  unsubscribe();

  expect(chart.listeners.size).toBe(0);
  expect(chart.removeListener.mock.calls.map(([event]) => event)).toEqual(SHELL_EVENTS);
});
