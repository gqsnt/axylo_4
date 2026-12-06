import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sunburstDriver } from "axylo/charts/sunburst";
import { treemapDriver, type TreemapOptions } from "axylo/charts/treemap";
import { mount } from "axylo/shell";
import { hydrate } from "../src/client.js";
import { renderToString } from "../src/index.js";
import { VirtualElement } from "../src/vdom.js";
import { DocumentFixture, loadFixture, type Parsed } from "./hydration-dom.js";

const size = { width: 1024, height: 768 };
type Driver = typeof treemapDriver;
const options = (values: readonly number[], blank = -1): TreemapOptions => ({
  label: "Portfolio",
  data: {
    label: "Root",
    children: values.map((value, i) => ({
      id: String(i),
      label: i === blank ? "" : "C" + i,
      value,
    })),
  },
});

async function fresh(driver: Driver, input: TreemapOptions, frame = size) {
  const doc = new DocumentFixture();
  const host = doc.createElement("div");
  doc.body.append(host);
  const chart = mount(host as unknown as HTMLElement, driver, { options: input, size: frame });
  await chart.ready;
  return { chart, doc, svg: host.children[0]!.children[1]!.children[0]! };
}

// The sparse SVG paints each label immediately after the mark it names. Compound paths use
// distinct palette fills and the empty view has just a message. The charts have no fragment ids.
function marks(svg: VirtualElement) {
  const result = new Map<string, VirtualElement>();
  let index: string | null = null;
  for (const node of svg.children) {
    if (node.localName !== "text") index = node.getAttribute("data-index");
    const role = node.localName + "/" + (index ?? node.getAttribute("fill"));
    expect(result.has(role)).toBe(false);
    result.set(role, node);
  }
  return result;
}

function parsed(node: VirtualElement): Parsed {
  return {
    tag: node.localName,
    ns: node.namespaceURI,
    attributes: Object.fromEntries(node.attrEntries()),
    text: node.children.length ? "" : node.textContent,
    children: node.children.map(parsed),
  };
}

function server(driver: Driver, input: TreemapOptions) {
  let root!: VirtualElement;
  const { summary, svg } = renderToString(
    {
      ...driver,
      measureAndRender(s, env, el, mask) {
        driver.measureAndRender(s, env, el, mask);
        root = el as unknown as VirtualElement;
      },
    },
    input,
    { ...size, idPrefix: "portfolio" },
  );
  expect(root.toHTML()).toBe(svg);
  const el = (
    tag: string,
    attributes: Record<string, string>,
    children: Parsed[] = [],
    text = "",
  ): Parsed => ({ tag, ns: null, attributes, children, text });
  return loadFixture(
    el(
      "figure",
      {
        class: "axylo axylo-figure",
        role: "figure",
        "aria-label": "Portfolio",
        "aria-describedby": "portfolio-summary",
        "data-axylo-ssr": "1",
        "data-axylo-driver": driver.kind + " 1 en",
      },
      [
        el("p", { id: "portfolio-summary" }, [], summary),
        el("div", { class: "axylo-stage" }, [parsed(root)]),
        el("div", { "aria-live": "polite", "aria-atomic": "true" }),
      ],
    ),
  );
}

afterEach(() => vi.restoreAllMocks());

for (const driver of [treemapDriver, sunburstDriver]) {
  describe(driver.kind, () => {
    it("adopts all server marks and removes just one name when its label becomes empty", async () => {
      const values = Array<number>(128).fill(1);
      const input = options(values);
      const { svg, host, doc } = server(driver, input);
      const initial = marks(svg);
      const serverAttrs = Object.fromEntries(svg.attrEntries());
      const serverMarks = svg.children.map((node) => node.toHTML());
      const name = initial.get("text/2")!;
      expect(name.textContent).toBe("C1");
      svg.focus();
      const chart = hydrate(host as unknown as HTMLElement, driver, { options: input, size });
      await chart.ready;
      expect(doc.created).toBe(0);
      expect(doc.activeElement).toBe(svg);
      expect(Object.fromEntries(svg.attrEntries())).toEqual(serverAttrs);
      expect(svg.children.map((node) => node.toHTML())).toEqual(serverMarks);
      const originalSvg = svg.toHTML();
      const adopted = marks(svg);
      for (const [role, node] of initial) expect(adopted.get(role)).toBe(node);

      const write = vi.spyOn(VirtualElement.prototype, "setAttribute");
      const erase = vi.spyOn(VirtualElement.prototype, "removeAttribute");
      const remove = vi.spyOn(VirtualElement.prototype, "remove");
      const insert = vi.spyOn(VirtualElement.prototype, "insertBefore");
      chart.update(options(values, 1));
      doc.flush();
      expect(doc.created).toBe(0);
      expect(write).not.toHaveBeenCalled();
      expect(erase).not.toHaveBeenCalled();
      expect(remove.mock.contexts).toEqual([name]);
      expect(insert).not.toHaveBeenCalled();
      const retained = marks(svg);
      for (const [role, node] of initial) if (node !== name) expect(retained.get(role)).toBe(node);

      chart.update(input);
      doc.flush();
      expect(doc.created).toBe(1);
      expect(insert).toHaveBeenCalledTimes(1);
      expect(remove).toHaveBeenCalledTimes(1);
      const restored = marks(svg).get("text/2");
      expect(write.mock.contexts.every((node) => node === restored)).toBe(true);
      expect(svg.toHTML()).toBe(originalSvg);
      chart.destroy();
    });

    it("keeps feature-owned siblings on opposite sides of its marks after a partial clear", async () => {
      const input = options([1, 1, 1, 1]);
      const { chart, doc, svg } = await fresh(driver, input);
      const original = svg.children.map((node) => node.toHTML());
      const back = doc.createElementNS(svg.namespaceURI, "g");
      const front = doc.createElementNS(svg.namespaceURI, "g");
      svg.insertBefore(back, svg.firstElementChild);
      svg.append(front);
      const lost = svg.children[1]!;
      lost.remove();
      chart.update(input);
      doc.flush();
      expect(svg.firstElementChild).toBe(back);
      expect(svg.lastElementChild).toBe(front);
      expect(svg.children.slice(1, -1).map((node) => node.toHTML())).toEqual(original);
      chart.destroy();
    });

    it("adopts both the empty note and palette batches, and rejects a malformed server label", async () => {
      for (const values of [[], Array<number>(205).fill(1)]) {
        const input = options(values);
        const { svg, host, doc } = server(driver, input);
        const original = [...svg.children];
        expect(original.length).toBeGreaterThan(0);
        const chart = hydrate(host as unknown as HTMLElement, driver, { options: input, size });
        await chart.ready;
        expect(doc.created).toBe(0);
        expect(svg.children.length).toBe(original.length);
        for (const [i, node] of original.entries()) expect(svg.children[i]).toBe(node);
        chart.destroy();
      }
      const input = options([1, 1, 1]);
      const { svg, host, doc } = server(driver, input);
      const modeled = marks(svg);
      const label = modeled.get("text/2")!;
      const valid = label.toHTML();
      label.append(doc.createElementNS(svg.namespaceURI, "title"));
      doc.created = 0;
      const chart = hydrate(host as unknown as HTMLElement, driver, { options: input, size });
      await chart.ready;
      expect(doc.created).toBe(1);
      expect(label.parentNode).toBeNull();
      const adopted = marks(svg);
      expect(adopted.get("text/2")!.toHTML()).toBe(valid);
      for (const [role, node] of modeled) if (node !== label) expect(adopted.get(role)).toBe(node);
      chart.destroy();
    });

    it("writes exactly the attributes a one-weight update and a resize change", async () => {
      const values = Array<number>(160).fill(1);
      const { chart, doc, svg } = await fresh(driver, options(values));
      values[1] = 0.01;
      const input = options(values);
      const small = { width: 400, height: 320 };
      for (const frame of [size, small]) {
        const { chart: reference, svg: clean } = await fresh(driver, input, frame);
        const before = marks(svg),
          expected = marks(clean);
        let writes = 0,
          erases = 0;
        for (const [role, node] of expected) {
          const old = before.get(role);
          for (const [key, value] of node.attrEntries())
            if (old?.getAttribute(key) !== value) writes++;
          for (const key of old?.getAttributeNames() ?? []) if (!node.hasAttribute(key)) erases++;
        }
        // The SVG viewport is the only shell geometry changed by resize.
        for (const [key, value] of clean.attrEntries())
          if (svg.getAttribute(key) !== value) writes++;
        doc.created = 0;
        const write = vi.spyOn(VirtualElement.prototype, "setAttribute");
        const erase = vi.spyOn(VirtualElement.prototype, "removeAttribute");
        const remove = vi.spyOn(VirtualElement.prototype, "remove");
        const insert = vi.spyOn(VirtualElement.prototype, "insertBefore");
        if (frame === size) chart.update(input);
        else chart.resize(frame.width, frame.height);
        doc.flush();
        expect(doc.created).toBe([...expected.keys()].filter((role) => !before.has(role)).length);
        expect(remove).toHaveBeenCalledTimes(
          [...before.keys()].filter((role) => !expected.has(role)).length,
        );
        expect(insert).toHaveBeenCalledTimes(doc.created);
        expect(write).toHaveBeenCalledTimes(writes);
        expect(erase).toHaveBeenCalledTimes(erases);
        const after = marks(svg);
        for (const [role, node] of before)
          if (expected.has(role)) expect(after.get(role)).toBe(node);
        expect(svg.toHTML()).toBe(clean.toHTML());
        vi.restoreAllMocks();
        reference.destroy();
      }
      chart.destroy();
    });

    it("matches a fresh SVG across empty, sparse, and batched views", async () => {
      const wide = Array<number>(205).fill(1);
      await fc.assert(
        fc.asyncProperty(
          fc.array(fc.integer({ min: 0, max: 30 }), { minLength: 1, maxLength: 20 }),
          fc.array(fc.integer({ min: 0, max: 30 }), { minLength: 1, maxLength: 20 }),
          fc.boolean(),
          async (a, b, showLabels) => {
            const { chart, doc, svg } = await fresh(driver, options(a));
            for (const input of [
              options(wide),
              options([]),
              { ...options(b), labels: showLabels ? ("auto" as const) : ("none" as const) },
              options(a),
            ]) {
              chart.update(input);
              doc.flush();
              const clean = await fresh(driver, input);
              expect(svg.toHTML()).toBe(clean.svg.toHTML());
              clean.chart.destroy();
            }
            chart.destroy();
          },
        ),
        { numRuns: 20 },
      );
    });
  });
}
