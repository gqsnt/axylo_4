import sizeCaps from "../../../scripts/size-caps.json" with { type: "json" };
import path from "node:path";
import zlib from "node:zlib";
import { performance } from "node:perf_hooks";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import { compact, sparkline } from "../src/charts/compact";

const { gzip9Bytes } = sizeCaps;

class FakeEl {
  localName: string;
  isConnected = true;
  attrs = new Map<string, string>();
  children: FakeEl[] = [];
  parentNode: FakeEl | null = null;
  setAttrCalls = 0;
  removeAttrCalls = 0;
  constructor(
    public ownerDocument: FakeDoc,
    tag: string,
    public clientWidth = 120,
    public clientHeight = 32,
  ) {
    this.localName = tag;
  }
  setAttribute(k: string, v: string): void {
    this.setAttrCalls++;
    this.attrs.set(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  removeAttribute(k: string): void {
    this.removeAttrCalls++;
    this.attrs.delete(k);
  }
  append(...nodes: FakeEl[]): void {
    for (const n of nodes) {
      if (n.parentNode) n.remove();
      n.parentNode = this;
      this.children.push(n);
    }
  }
  remove(): void {
    if (!this.parentNode) return;
    const i = this.parentNode.children.indexOf(this);
    if (i >= 0) this.parentNode.children.splice(i, 1);
    this.parentNode = null;
  }
  count(): number {
    let n = 0;
    for (const c of this.children) n += 1 + c.count();
    return n;
  }
}

class FakeDoc {
  private readonly resizeCallbacks = new Set<() => void>();
  defaultView: Record<string, unknown>;
  constructor(dpr = 2) {
    const doc = this;
    this.defaultView = {
      devicePixelRatio: dpr,
      ResizeObserver: class {
        constructor(private readonly deliver: () => void) {
          doc.resizeCallbacks.add(deliver);
        }
        observe() {}
        unobserve() {}
        disconnect() {
          doc.resizeCallbacks.delete(this.deliver);
        }
      },
    };
  }
  get resizeObservers(): number {
    return this.resizeCallbacks.size;
  }
  notifyResize(): void {
    for (const deliver of [...this.resizeCallbacks]) deliver();
  }
  createElement(tag: string, w = 120, h = 32): FakeEl {
    return new FakeEl(this, tag, w, h);
  }
  createElementNS(_ns: string, tag: string): FakeEl {
    return new FakeEl(this, tag);
  }
}

describe("P1-C: compact() / sparkline() hot-path performance & DOM reuse", () => {
  it("reuses <svg> and <path> in place on update() and resize() with minimal attribute writes", () => {
    expect(sparkline).toBe(compact);
    const doc = new FakeDoc(2);
    const host = doc.createElement("div");
    const valuesA = Float64Array.from({ length: 120 }, (_, i) => Math.sin(i / 8) * 50 + 100);
    const valuesB = Float64Array.from({ length: 120 }, (_, i) => Math.cos(i / 8) * 50 + 100);

    const handle = compact(host as unknown as HTMLElement, {
      values: valuesA,
      kind: "line",
      width: 120,
      height: 32,
      label: "Latency",
    });

    const svg = host.children[0]!;
    const pathEl = svg.children[0]!;
    expect(host.count()).toBe(2);
    expect(doc.resizeObservers).toBe(0);

    // Streaming data update with same dimensions/kind/color/label: only `d` is mutated!
    svg.setAttrCalls = 0;
    pathEl.setAttrCalls = 0;
    handle.update({
      values: valuesB,
      kind: "line",
      width: 120,
      height: 32,
      label: "Latency",
    });
    expect(host.children[0]).toBe(svg);
    expect(svg.children[0]).toBe(pathEl);
    expect(svg.setAttrCalls).toBe(0);
    expect(pathEl.setAttrCalls).toBe(1);

    // Updating dimensions mutates <svg> viewBox/width/height + <path> d in-place without rebuilding nodes.
    handle.update({ values: valuesB, kind: "line", width: 180, height: 40, label: "Latency" });
    expect(host.children[0]).toBe(svg);
    expect(svg.children[0]).toBe(pathEl);
    expect(host.count()).toBe(2);
    expect(svg.getAttribute("viewBox")).toBe("0 0 180 40");

    // Both observed and explicit resize() reuse the nodes of an auto-sized compact chart.
    const autoHost = doc.createElement("div", 140, 36);
    const autoHandle = compact(autoHost as unknown as HTMLElement, {
      values: valuesA,
      label: "Auto",
    });
    const autoSvg = autoHost.children[0]!;
    const autoPath = autoSvg.children[0]!;
    autoHost.clientWidth = 175;
    doc.notifyResize();
    expect(autoSvg.getAttribute("viewBox")).toBe("0 0 175 36");
    autoPath.setAttrCalls = 0;
    doc.notifyResize();
    expect(autoPath.setAttrCalls).toBe(0);
    autoHandle.resize(200, 48);
    expect(autoHost.children[0]).toBe(autoSvg);
    expect(autoSvg.children[0]).toBe(autoPath);
    expect(autoSvg.getAttribute("viewBox")).toBe("0 0 200 48");
    expect(doc.resizeObservers).toBe(0);
    autoHandle.destroy();

    // Switching kind updates attributes cleanly in-place without stale stroke-linecap/fill-opacity.
    handle.update({ values: valuesB, kind: "area", width: 180, height: 40, label: "Latency" });
    expect(host.children[0]).toBe(svg);
    expect(svg.children[0]).toBe(pathEl);
    expect(pathEl.getAttribute("fill-opacity")).toBe("0.25");
    expect(pathEl.getAttribute("stroke-linecap")).toBeNull();

    handle.update({ values: valuesB, kind: "bar", width: 180, height: 40, label: "Latency" });
    expect(host.children[0]).toBe(svg);
    expect(svg.children[0]).toBe(pathEl);
    expect(pathEl.getAttribute("fill-opacity")).toBeNull();
    expect(pathEl.getAttribute("stroke-width")).toBeNull();
    expect(pathEl.getAttribute("stroke-linejoin")).toBeNull();

    handle.destroy();
    expect(host.count()).toBe(0);
  });

  it("keeps one responsive observer when detached charts are destroyed after replacement charts mount", () => {
    const doc = new FakeDoc();
    const values = Float64Array.of(1, 2, 1);
    const charts: ReturnType<typeof compact>[] = [];
    try {
      for (let i = 0; i < 10; i++) {
        const oldHost = doc.createElement("div");
        const stale = compact(oldHost as unknown as HTMLElement, { values });
        oldHost.isConnected = false;
        doc.notifyResize();

        const host = doc.createElement("div");
        charts.push(compact(host as unknown as HTMLElement, { values }));
        stale.destroy();
        expect(doc.resizeObservers).toBe(1);
        host.clientWidth = 146;
        doc.notifyResize();
        expect(host.children[0]!.getAttribute("viewBox")).toBe("0 0 146 32");
      }
    } finally {
      for (const chart of charts) chart.destroy();
    }
    expect(doc.resizeObservers).toBe(0);
  });

  it("emits compact tenth-pixel SVG paths (<= 1 decimal digit, no -0 or NaN) across all kinds", () => {
    const doc = new FakeDoc(1);
    const values = [10.123456, 25.987654, NaN, -4.444444, 0, 18.666666];
    for (const kind of ["line", "area", "bar"] as const) {
      const host = doc.createElement("div");
      const h = compact(host as unknown as HTMLElement, { values, kind, width: 113, height: 37 });
      const d = host.children[0]!.children[0]!.getAttribute("d")!;
      expect(d.length).toBeGreaterThan(0);
      expect(d).not.toContain("NaN");
      expect(d).not.toContain("-0,");
      expect(d).not.toMatch(/\.\d{2,}/);
      h.destroy();
    }
  });

  it("mounts 40-chart KPI dashboard (40 x 120 pts) with 0 ResizeObservers, 0 tab stops, <= 80 DOM nodes in < 3 ms", () => {
    const doc = new FakeDoc(2);
    const values = Float64Array.from({ length: 120 }, (_, i) => Math.sin(i / 8) * 50 + 100);
    const nextValues = Float64Array.from({ length: 120 }, (_, i) => Math.cos(i / 7) * 40 + 90);
    const kinds = ["line", "area", "bar"] as const;

    // Warmup JIT
    for (let w = 0; w < 8; w++) {
      const wh = [];
      for (let i = 0; i < 40; i++) {
        wh.push(
          compact(doc.createElement("div") as unknown as HTMLElement, {
            values,
            kind: kinds[i % 3],
            width: 120,
            height: 32,
            label: `KPI ${i}`,
          }),
        );
      }
      for (const h of wh) h.destroy();
    }

    const hosts: FakeEl[] = Array.from({ length: 40 }, () => doc.createElement("div"));
    const handles = new Array<ReturnType<typeof compact>>(40);

    const t0 = performance.now();
    for (let i = 0; i < 40; i++) {
      handles[i] = compact(hosts[i] as unknown as HTMLElement, {
        values,
        kind: kinds[i % 3],
        width: 120,
        height: 32,
        label: `KPI ${i + 1}`,
      });
    }
    const mountMs = performance.now() - t0;

    const totalNodes = hosts.reduce((acc, h) => acc + h.count(), 0);
    const tabStops = hosts.filter((h) => h.children[0]!.getAttribute("tabindex") !== null).length;
    expect(doc.resizeObservers).toBe(0);
    expect(tabStops).toBe(0);
    expect(totalNodes).toBeLessThanOrEqual(80);
    expect(totalNodes).toBe(80);
    // Wall-clock budgets are enforced only on a serial host run (AXYLO_PERF=1): parallel workers under load flake.
    if (process.env.AXYLO_PERF === "1") expect(mountMs).toBeLessThan(3);

    // Also verify 40-chart in-place update stays < 3 ms and preserves exact DOM nodes.
    const svgsBefore = hosts.map((h) => h.children[0]);
    const pathsBefore = hosts.map((h) => h.children[0]!.children[0]);
    const u0 = performance.now();
    for (let i = 0; i < 40; i++) {
      handles[i]!.update({
        values: nextValues,
        kind: kinds[i % 3],
        width: 120,
        height: 32,
        label: `KPI ${i + 1}`,
      });
    }
    const updateMs = performance.now() - u0;
    if (process.env.AXYLO_PERF === "1") expect(updateMs).toBeLessThan(3);
    for (let i = 0; i < 40; i++) {
      expect(hosts[i]!.children[0]).toBe(svgsBefore[i]);
      expect(hosts[i]!.children[0]!.children[0]).toBe(pathsBefore[i]);
    }

    for (const h of handles) h.destroy();
  });

  it("enforces the compact gzip-9 cap and 0 B bare import", async () => {
    const pkgRoot = path.resolve(import.meta.dirname, "..");

    const bare = await build({
      stdin: { contents: `import '${path.join(pkgRoot, "src/charts/compact.ts")}';`, resolveDir: pkgRoot },
      bundle: true,
      minify: true,
      format: "esm",
      write: false,
      define: { __DEV__: "false" },
    });
    expect(bare.outputFiles[0]!.contents.length).toBe(0);

    const exported = await build({
      stdin: { contents: `export * from '${path.join(pkgRoot, "src/charts/compact.ts")}';`, resolveDir: pkgRoot },
      bundle: true,
      minify: true,
      format: "esm",
      write: false,
      define: { __DEV__: "false" },
    });
    const gz = zlib.gzipSync(exported.outputFiles[0]!.contents, { level: 9 }).length;
    expect(gz).toBeLessThanOrEqual(gzip9Bytes["axylo/charts/compact"]);
  });
});
