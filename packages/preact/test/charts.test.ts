import { barDriver } from "axylo/charts/bar";
import { donutDriver } from "axylo/charts/donut";
import { lineDriver } from "axylo/charts/line";
import { scatterDriver } from "axylo/charts/scatter";
import { expect, test, vi } from "vitest";
import { AxyloBar, AxyloDonut, AxyloLine, AxyloScatter, createPreactChart } from "../src/charts.js";
import { AxyloChart } from "../src/component.js";

vi.mock("../src/component.js", () => ({
  AxyloChart: vi.fn(() => ({ type: "div", props: {}, key: null })),
}));

const props = {
  options: { data: { x: [1, 2], series: [{ name: "A", values: [4, 7] }] } },
  size: { width: 640, height: 360 },
  class: "plot",
  onReady: vi.fn(),
};

test("createPreactChart forwards props and fixes the driver for the component", () => {
  const driver = { ...lineDriver };
  const Chart = createPreactChart(driver);
  const propsWithDriver = { ...props, driver: barDriver };
  const rendered = Chart(propsWithDriver);

  expect(AxyloChart).toHaveBeenLastCalledWith({ ...props, driver });
  expect(vi.mocked(AxyloChart).mock.lastCall?.[0].driver).toBe(driver);
  expect(rendered).toBe(vi.mocked(AxyloChart).mock.results.at(-1)?.value);
});

test("line and bar wrappers bind their corresponding drivers", () => {
  AxyloLine(props);
  expect(vi.mocked(AxyloChart).mock.lastCall?.[0].driver).toBe(lineDriver);

  AxyloBar(props);
  expect(vi.mocked(AxyloChart).mock.lastCall?.[0].driver).toBe(barDriver);
});

test("scatter and donut wrappers bind their corresponding drivers", () => {
  AxyloScatter({ ...props, options: { series: [] } });
  expect(vi.mocked(AxyloChart).mock.lastCall?.[0].driver).toBe(scatterDriver);

  AxyloDonut({ ...props, options: { data: [] } });
  expect(vi.mocked(AxyloChart).mock.lastCall?.[0].driver).toBe(donutDriver);
});
