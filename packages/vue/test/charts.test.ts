import { barDriver } from "axylo/charts/bar";
import { donutDriver } from "axylo/charts/donut";
import { lineDriver } from "axylo/charts/line";
import { scatterDriver } from "axylo/charts/scatter";
import { AxyloBar, AxyloDonut, AxyloLine, AxyloScatter, createVueChart } from "@axylo/vue";
import { beforeEach, expect, test, vi } from "vitest";

const { mountChart, update, onMounted, watch } = vi.hoisted(() => ({
  mountChart: vi.fn(),
  update: vi.fn(),
  onMounted: vi.fn<(callback: () => void) => void>(),
  watch: vi.fn<(source: () => unknown, callback: (config: unknown) => void) => void>(),
}));

vi.mock("vue", () => ({
  defineComponent: (options: object) => options,
  h: (type: string, props: object) => ({ type, props }),
  onMounted,
  onBeforeUnmount: vi.fn(),
  shallowRef: (value: unknown) => ({ value }),
  watch,
}));

vi.mock("../../framework-core/src/controller.js", () => ({
  createAxyloController: mountChart,
}));

beforeEach(() => {
  vi.clearAllMocks();
  mountChart.mockReturnValue({ update });
});

const context = { emit: vi.fn(), expose: vi.fn() };
const series = [{ name: "A", values: [4, 7] }];
const lineOptions = { data: { x: [1, 2], series } };
const host = {};

function mount(render: () => { props: Record<string, unknown> | null }) {
  const ref = render().props!.ref as { value: unknown };
  ref.value = host;
  onMounted.mock.calls[0]![0]();
}

test("createVueChart binds the driver on mount and keeps reading updated props", () => {
  const driver = { ...lineDriver, kind: "custom" };
  const Chart = createVueChart(driver);
  const props = { options: lineOptions, size: { width: 640, height: 360 } };

  expect(Chart.props).not.toHaveProperty("driver");
  expect(Chart.props.options.required).toBe(true);
  mount(Chart.setup(props, context));
  expect(mountChart).toHaveBeenCalledWith(host, expect.objectContaining(props));
  expect(mountChart.mock.calls[0]![1].driver).toBe(driver);

  props.options = { data: { x: [3, 4], series } };
  props.size = { width: 480, height: 280 };
  const [readConfig, applyConfig] = watch.mock.calls[0]!;
  applyConfig(readConfig());
  expect(update).toHaveBeenCalledWith(expect.objectContaining(props));
  expect(update.mock.calls[0]![0].driver).toBe(driver);
});

test.each([
  [lineDriver, () => AxyloLine.setup({ options: lineOptions }, context)],
  [barDriver, () => AxyloBar.setup({ options: { categories: ["A", "B"], series } }, context)],
  [scatterDriver, () => AxyloScatter.setup({ options: { series: [{ x: [1, 2], y: [4, 7] }] } }, context)],
  [donutDriver, () => AxyloDonut.setup({ options: { data: [{ label: "A", value: 4 }] } }, context)],
] as const)("$kind wrapper mounts its chart driver", (driver, setup) => {
  mount(setup());
  expect(mountChart.mock.calls[0]![1].driver).toBe(driver);
});
