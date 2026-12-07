import { lineDriver, type LineOptions, type LinePoint, type LineStreamDelta } from "axylo";
import type { MountOptions, ShellChartBase, ShellEvent } from "axylo/shell";
import {
  bindDriverConfig,
  bindFrameworkEvents,
  createAxyloController,
  createDriverConfig,
  hasSsrFrame,
  mountOrHydrate,
  SHELL_EVENTS,
  type AxyloChartHandle,
  type AxyloController,
  type AxyloControllerConfig,
  type AxyloFrameworkEvents,
  type AxyloFrameworkProps,
} from "@axylo/framework-core";
import { expect, expectTypeOf, test } from "vitest";
import * as controller from "../src/controller.js";
import * as events from "../src/events.js";
import * as presets from "../src/presets.js";
import * as ssr from "../src/ssr.js";

test("re-exports the framework primitives", () => {
  expect(createAxyloController).toBe(controller.createAxyloController);
  expect(bindDriverConfig).toBe(presets.bindDriverConfig);
  expect(bindFrameworkEvents).toBe(events.bindFrameworkEvents);
  expect(SHELL_EVENTS).toBe(events.SHELL_EVENTS);
  expect(hasSsrFrame).toBe(ssr.hasSsrFrame);
  expect(mountOrHydrate).toBe(ssr.mountOrHydrate);
});

test("exposes the public framework types", () => {
  expectTypeOf<AxyloChartHandle<LineOptions, LinePoint>>()
    .toEqualTypeOf<ShellChartBase<LineOptions, LinePoint>>();
  expectTypeOf<AxyloController<LineOptions, LinePoint>>()
    .toEqualTypeOf<controller.AxyloController<LineOptions, LinePoint>>();
  expectTypeOf<AxyloFrameworkEvents>()
    .toEqualTypeOf<Partial<Record<ShellEvent, (detail: unknown) => void>>>();
  expectTypeOf<AxyloFrameworkProps<LineOptions, unknown, LinePoint>>()
    .toExtend<MountOptions<LineOptions>>();
  expectTypeOf<AxyloControllerConfig<LineOptions, unknown, LinePoint>>()
    .toEqualTypeOf<controller.AxyloControllerConfig<LineOptions, unknown, LinePoint>>();
});

test("binds the driver to a fresh config without changing the props", () => {
  const options: LineOptions = { data: { x: [1], series: [{ name: "A", values: [2] }] } };
  const rest = Object.freeze({ options, size: { width: 640, height: 360 }, hydrate: false });
  const config = createDriverConfig(lineDriver, rest);

  expect(config).not.toBe(rest);
  expect(config).toEqual({ ...rest, driver: lineDriver });
  expect(config.driver).toBe(lineDriver);
  expect(config.options).toBe(options);
  expect(rest).not.toHaveProperty("driver");
  expectTypeOf(config).toEqualTypeOf<
    AxyloControllerConfig<LineOptions, Parameters<typeof lineDriver.summary>[0], LinePoint, LineStreamDelta>
  >();
});
