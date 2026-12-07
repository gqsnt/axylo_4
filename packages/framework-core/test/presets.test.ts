import { lineDriver, type LineOptions, type LinePoint, type LineStreamDelta } from "axylo";
import { expect, expectTypeOf, test, vi } from "vitest";
import type { AxyloControllerConfig } from "../src/controller.js";
import { bindDriverConfig, type DriverBoundProps } from "../src/presets.js";

test("binds a driver to a fresh config and preserves frozen props", () => {
  const options: LineOptions = { data: { x: [1], series: [{ name: "A", values: [2] }] } };
  const size = { width: 640, height: 360 };
  const hydrate = false;
  const events = { render: vi.fn() };
  const onReady = vi.fn();
  const features = [] as const;
  const props: DriverBoundProps<LineOptions, typeof features> = Object.freeze({
    options, size, hydrate, events, onReady, features,
  });

  const config = bindDriverConfig(lineDriver, props);

  expect(config).not.toBe(props);
  expect(bindDriverConfig(lineDriver, props)).not.toBe(config);
  expect(config.driver).toBe(lineDriver);
  expect(config.options).toBe(options);
  expect(config.size).toBe(size);
  expect(config.hydrate).toBe(hydrate);
  expect(config.events).toBe(events);
  expect(config.onReady).toBe(onReady);
  expect(config.features).toBe(features);
  expect(props).toEqual({ options, size, hydrate, events, onReady, features });
  expectTypeOf(config).toEqualTypeOf<
    AxyloControllerConfig<LineOptions, Parameters<typeof lineDriver.summary>[0], LinePoint, LineStreamDelta>
  >();
});
