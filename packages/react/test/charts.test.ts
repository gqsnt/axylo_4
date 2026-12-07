import { AxyloBar, AxyloChart, AxyloLine, createReactChart, type AxyloChartRef } from "@axylo/react";
import { barDriver, type BarOptions } from "axylo/charts/bar";
import { lineDriver, type LineOptions, type LinePoint } from "axylo/charts/line";
import type { Ref } from "react";
import { expect, expectTypeOf, test, vi } from "vitest";

vi.mock("react", () => ({
  forwardRef: (render: (props: object, ref: unknown) => unknown) =>
    ({ ref, ...props }: { ref?: unknown }) => render(props, ref),
  createElement: (type: unknown, props: object) => ({ type, props }),
}));

const lineOptions: LineOptions = {
  data: { x: [1, 2], series: [{ name: "A", values: [4, 7] }] },
};

test("createReactChart binds the driver and forwards chart props and ref", () => {
  const driver = { ...lineDriver, kind: "custom-line" };
  const Chart = createReactChart(driver);
  const ref = { current: null };
  const onReady = vi.fn();
  const props = { options: lineOptions, className: "plot", onReady, ref };
  const propsWithDriver = { ...props, driver: lineDriver };

  expect(Chart(propsWithDriver)).toEqual({ type: AxyloChart, props: { ...props, driver } });
  expectTypeOf<Parameters<typeof Chart>[0]>().not.toHaveProperty("driver");
  expectTypeOf<Parameters<typeof Chart>[0]["ref"]>()
    .toEqualTypeOf<Ref<AxyloChartRef<LineOptions, LinePoint>> | undefined>();
});

test("AxyloLine and AxyloBar bind their respective drivers", () => {
  const barOptions: BarOptions = {
    data: { categories: ["A", "B"], series: [{ name: "Values", values: [4, 7] }] },
  };

  expect(AxyloLine({ options: lineOptions })).toHaveProperty("props.driver", lineDriver);
  expect(AxyloBar({ options: barOptions })).toHaveProperty("props.driver", barDriver);
  expectTypeOf<Parameters<typeof AxyloLine>[0]["options"]>().toEqualTypeOf<LineOptions>();
  expectTypeOf<Parameters<typeof AxyloBar>[0]["options"]>().toEqualTypeOf<BarOptions>();
});
