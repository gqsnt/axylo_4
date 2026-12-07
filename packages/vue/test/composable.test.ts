import { lineDriver } from "axylo";
import { beforeEach, expect, test, vi } from "vitest";
import { DocumentFixture } from "../../ssr/test/hydration-dom.js";
import { useAxyloChart } from "../src/composable.js";

const { onMounted } = vi.hoisted(() => ({ onMounted: vi.fn<(callback: () => void) => void>() }));

vi.mock("vue", () => ({ onMounted }));

beforeEach(() => {
  onMounted.mockClear();
});

const initialConfig = {
  driver: lineDriver,
  options: {
    label: "Initial",
    data: { x: [1, 2, 3], series: [{ name: "A", values: [4, 7, 5] }] },
  },
  size: { width: 640, height: 360 },
};

function fixture() {
  const doc = new DocumentFixture(); // VirtualDocument with focus and frame scheduling.
  const host = doc.createElement("div");
  doc.body.append(host);
  return { doc, host, container: host as unknown as HTMLElement };
}

test("mounts through onMounted, syncs in place, and disposes the chart once", async () => {
  const { doc, host, container } = fixture();
  const containerRef = { value: null as HTMLElement | null };
  const dispose = vi.fn(lineDriver.dispose);
  let config = { ...initialConfig, driver: { ...lineDriver, dispose } };
  const getConfig = vi.fn(() => config);
  const handle = useAxyloChart(containerRef, getConfig);

  containerRef.value = container;
  handle.sync();
  expect(handle.getChart()).toBeNull();
  expect(getConfig).not.toHaveBeenCalled();
  expect(onMounted).toHaveBeenCalledTimes(1);
  onMounted.mock.calls[0]![0]();
  const chart = handle.getChart()!;
  doc.flush();
  await chart.ready;
  const figure = host.firstElementChild!;
  expect(figure.getAttribute("aria-label")).toBe("Initial");

  config = {
    ...config,
    options: { ...config.options, label: "Updated" },
    size: { width: 600, height: 320 },
  };
  handle.sync();
  doc.flush();
  expect(handle.getChart()).toBe(chart);
  expect(host.firstElementChild).toBe(figure);
  expect(figure.getAttribute("aria-label")).toBe("Updated");
  const svg = figure.children[1]!.firstElementChild!;
  expect(svg.getAttribute("viewBox")).toBe("0 0 600 320");

  handle.openTable();
  expect(figure.classList.contains("axylo-table-open")).toBe(true);
  handle.closeTable();
  expect(figure.classList.contains("axylo-table-open")).toBe(false);
  handle.focusPoint(2);
  expect(chart.readout()).toMatchObject({ index: 2 });
  handle.resize(500, 300);
  doc.flush();
  expect(svg.getAttribute("viewBox")).toBe("0 0 500 300");

  handle.destroy();
  handle.destroy();
  handle.sync();
  doc.flush();
  expect(handle.getChart()).toBeNull();
  expect(host.children).toHaveLength(0);
  expect(dispose).toHaveBeenCalledTimes(1);
});

test("can sync once the config and container become available after mount", async () => {
  const { doc, container } = fixture();
  const containerRef = { value: null as HTMLElement | null };
  let config: typeof initialConfig | null = null;
  const handle = useAxyloChart(containerRef, () => config);

  onMounted.mock.calls[0]![0]();
  config = initialConfig;
  handle.sync();
  expect(handle.getChart()).toBeNull();

  containerRef.value = container;
  config = null;
  handle.sync();
  expect(handle.getChart()).toBeNull();

  config = initialConfig;
  handle.sync();
  doc.flush();
  await handle.getChart()!.ready;
  handle.destroy();
});
