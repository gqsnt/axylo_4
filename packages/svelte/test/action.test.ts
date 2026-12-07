import { describe, expect, it, vi } from "vitest";
import { lineDriver } from "axylo/charts/line";
import { mount, type ThemeRoot } from "axylo/shell";
import { DocumentFixture } from "../../ssr/test/hydration-dom.js";
import { axylo } from "../src/action.js";

const options = {
  label: "Trace",
  data: { x: [1, 2, 3], series: [{ name: "A", values: [1, 3, 2] }] },
};
const size = { width: 640, height: 360 };
const params = { driver: lineDriver, options, size };

function fixture() {
  const doc = new DocumentFixture();
  const host = doc.createElement("div");
  host.clientWidth = 480;
  host.clientHeight = 270;
  doc.body.append(host);
  return { doc, host, node: host as unknown as HTMLElement };
}

describe("axylo Svelte action", () => {
  it("mounts, updates options and resizes while retaining the same figure and SVG", async () => {
    const { doc, host, node } = fixture();
    const current = { ...params, size: { ...size } };
    const action = axylo(node, current);
    await Promise.resolve();

    const figure = host.firstElementChild!;
    const svg = figure.children[1]!.firstElementChild!;
    expect(figure.getAttribute("aria-label")).toBe("Trace");
    expect(svg.getAttribute("viewBox")).toBe("0 0 640 360");

    const nextOptions = { ...options, label: "Updated trace" };
    current.options = nextOptions;
    current.size.width = 400;
    current.size.height = 200;
    action.update(current);
    doc.flush();
    expect(host.firstElementChild).toBe(figure);
    expect(figure.children[1]!.firstElementChild).toBe(svg);
    expect(figure.getAttribute("aria-label")).toBe("Updated trace");
    expect(svg.getAttribute("viewBox")).toBe("0 0 400 200");

    action.update({ driver: lineDriver, options: nextOptions });
    doc.flush();
    expect(svg.getAttribute("viewBox")).toBe("0 0 480 270");
    action.destroy();
    expect(host.children).toHaveLength(0);
  });

  it("uses the current callbacks, including callbacks added after mount", async () => {
    const { doc, host, node } = fixture();
    const initialRender = vi.fn();
    const nextRender = vi.fn();
    const resize = vi.fn();
    const action = axylo(node, { ...params, events: { render: initialRender } });
    await Promise.resolve();
    const figure = host.firstElementChild;
    expect(initialRender).toHaveBeenCalledTimes(1);

    action.update({ ...params, events: { render: nextRender, resize } });
    action.update({ ...params, size: { width: 400, height: 200 }, events: { render: nextRender, resize } });
    doc.flush();
    expect(host.firstElementChild).toBe(figure);
    expect(initialRender).toHaveBeenCalledTimes(1);
    expect(nextRender).toHaveBeenCalledExactlyOnceWith(null);
    expect(resize).toHaveBeenCalledExactlyOnceWith(null);

    action.update(params);
    doc.flush();
    expect(nextRender).toHaveBeenCalledTimes(1);
    expect(resize).toHaveBeenCalledTimes(1);
    action.destroy();
  });

  it("remounts for driver, features, theme and focusability changes and disposes each chart", async () => {
    const { host, node } = fixture();
    const dispose = vi.fn(lineDriver.dispose!);
    const driver = { ...lineDriver, dispose };
    const cleanup = vi.fn();
    const feature = { id: "probe", setup: () => cleanup };
    const theme: ThemeRoot = {
      element: node,
      read: () => ({ values: {}, forcedColors: false }),
      invalidate() {},
    };
    const current = { ...params, driver };
    const action = axylo(node, current);
    await Promise.resolve();

    const first = host.firstElementChild;
    current.driver = { ...driver, kind: "second-line" };
    const nextDriver = current.driver;
    const features = [feature];
    const replacements = [
      current,
      { ...params, driver: nextDriver, features },
      { ...params, driver: nextDriver, features, theme },
    ];
    let previous = first;
    for (const [index, replacement] of replacements.entries()) {
      action.update(replacement);
      await Promise.resolve();
      expect(host.children).toHaveLength(1);
      expect(host.firstElementChild).not.toBe(previous);
      expect(dispose).toHaveBeenCalledTimes(index + 1);
      previous = host.firstElementChild;
    }

    action.update({ ...params, driver: nextDriver, features, theme, focusable: false });
    await Promise.resolve();
    const figure = host.firstElementChild!;
    expect(figure).not.toBe(previous);
    expect(figure.children[1]!.firstElementChild!.getAttribute("tabindex")).toBeNull();
    expect(dispose).toHaveBeenCalledTimes(4);
    expect(cleanup).toHaveBeenCalledTimes(2);

    action.destroy();
    action.destroy();
    expect(dispose).toHaveBeenCalledTimes(5);
    expect(cleanup).toHaveBeenCalledTimes(3);
    expect(host.children).toHaveLength(0);
  });

  it.each([undefined, false])("adopts compatible SSR markup according to hydrate=%s", async (hydrate) => {
    const { host, node } = fixture();
    const server = mount(node, lineDriver, { options, size });
    await server.ready;
    const figure = host.firstElementChild!;
    const svg = figure.children[1]!.firstElementChild!;
    server.destroy();
    figure.setAttribute("data-axylo-ssr", "1");
    figure.setAttribute("data-axylo-driver", "line 1 en");
    svg.setAttribute("width", String(size.width));
    svg.setAttribute("height", String(size.height));
    host.append(figure);

    const action = axylo(node, { ...params, hydrate });
    await Promise.resolve();
    expect(host.children).toHaveLength(1);
    if (hydrate === false) {
      expect(host.firstElementChild).not.toBe(figure);
    } else {
      expect(host.firstElementChild).toBe(figure);
      expect(figure.hasAttribute("data-axylo-ssr")).toBe(false);
    }
    action.destroy();
    expect(host.children).toHaveLength(0);
  });
});
