import { createEffect, onCleanup } from "solid-js";
import { lineDriver } from "axylo/charts/line";
import { afterEach, expect, test, vi } from "vitest";
import { DocumentFixture } from "../../ssr/test/hydration-dom.js";
import { AxyloChart, createAxyloChart } from "../src/index.js";

vi.mock("solid-js", () => ({
  createEffect: vi.fn(),
  onCleanup: vi.fn(),
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

test.each(["helper", "component"])("%s updates the mounted chart in place and disposes it", async (entry) => {
  const doc = new DocumentFixture();
  const dispose = vi.fn(lineDriver.dispose);
  const onReady = vi.fn();
  let width = 640;
  let options = {
    label: "Initial",
    data: { x: [1, 2, 3], series: [{ name: "A", values: [4, 7, 5] }] },
  };
  const props = {
    driver: { ...lineDriver, dispose },
    get options() { return options; },
    size: { get width() { return width; }, height: 360 },
    onReady,
  };

  let container: HTMLDivElement;
  if (entry === "helper") {
    container = doc.createElement("div") as unknown as HTMLDivElement;
    createAxyloChart(() => container, () => props);
  } else {
    vi.stubGlobal("document", doc);
    container = AxyloChart(props);
  }
  doc.body.append(container as unknown as ReturnType<DocumentFixture["createElement"]>);

  expect(container.firstElementChild).toBeNull();
  expect(createEffect).toHaveBeenCalledTimes(1);
  expect(onCleanup).toHaveBeenCalledTimes(1);
  const [runEffect] = vi.mocked(createEffect).mock.calls[0]!;
  const [cleanup] = vi.mocked(onCleanup).mock.calls[0]!;
  runEffect();
  await vi.waitFor(() => expect(onReady).toHaveBeenCalledTimes(1));
  const figure = container.firstElementChild;
  expect(figure?.getAttribute("aria-label")).toBe("Initial");

  options = { ...options, label: "Updated" };
  width = 600;
  runEffect();
  doc.flush();
  expect(container.firstElementChild).toBe(figure);
  expect(figure?.getAttribute("aria-label")).toBe("Updated");
  expect(figure?.children[1]?.firstElementChild?.getAttribute("viewBox")).toBe("0 0 600 360");
  expect(onReady).toHaveBeenCalledTimes(1);
  expect(dispose).not.toHaveBeenCalled();

  cleanup();
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(container.firstElementChild).toBeNull();
});
