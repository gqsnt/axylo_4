// K1b: tooltip and zoom resolve their stage through the shell handle, so non-line charts get readouts and
// stay free of charts/line.ts in their bundles.
import { describe, expect, it } from "vitest";
import path from "node:path";
import { build } from "esbuild";
import { line, type LineOptions, type LineState } from "../src/charts/line";
import { stream } from "../src/features/stream";
import { internalsOf } from "../src/shell/runtime";
import type { FeaturePlugin, ShellHost } from "../src/shell/contracts";
import { donut } from "../src/charts/donut";
import { bar } from "../src/charts/bar";
import { sankey } from "../src/charts/sankey";
import { chord } from "../src/charts/chord";
import { tooltip } from "../src/features/tooltip";
import { zoom } from "../src/features/zoom";

describe("K1b tooltip on any chart", () => {
  class DomNode {
    children: DomNode[] = [];
    parentNode: DomNode | null = null;
    attrs = new Map<string, string>();
    listeners = new Map<string, Set<(e: unknown) => void>>();
    style: Record<string, string> = {};
    textContent: string | null = "";
    hidden = false;
    id = "";
    tabIndex = 0;
    clientWidth = 640;
    clientHeight = 300;
    offsetWidth = 80;
    offsetHeight = 24;
    constructor(
      readonly localName: string,
      readonly ownerDocument: FakeDoc,
    ) {}
    get className(): string {
      return this.attrs.get("class") ?? "";
    }
    set className(v: string) {
      this.attrs.set("class", v);
    }
    setAttribute(k: string, v: string): void {
      this.attrs.set(k, v);
    }
    getAttribute(k: string): string | null {
      return this.attrs.get(k) ?? null;
    }
    hasAttribute(k: string): boolean {
      return this.attrs.has(k);
    }
    removeAttribute(k: string): void {
      this.attrs.delete(k);
    }
    append(...nodes: (DomNode | string)[]): void {
      for (const n of nodes) {
        if (typeof n === "string") this.textContent = (this.textContent ?? "") + n;
        else {
          n.parentNode = this;
          this.children.push(n);
        }
      }
    }
    appendChild(n: DomNode): DomNode {
      n.parentNode = this;
      this.children.push(n);
      return n;
    }
    insertBefore(n: DomNode, ref: DomNode | null): DomNode {
      n.parentNode = this;
      const i = ref ? this.children.indexOf(ref) : -1;
      if (i < 0) this.children.push(n);
      else this.children.splice(i, 0, n);
      return n;
    }
    replaceChildren(...nodes: DomNode[]): void {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    }
    get lastElementChild(): DomNode | null {
      return this.children[this.children.length - 1] ?? null;
    }
    remove(): void {
      if (this.parentNode)
        this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      this.parentNode = null;
    }
    closest(tag: string): DomNode | null {
      let cur: DomNode | null = this;
      while (cur) {
        if (cur.localName === tag) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelectorAll(sel: string): DomNode[] {
      const wantSvg = sel === "svg.axylo-svg";
      const out: DomNode[] = [];
      const walk = (n: DomNode): void => {
        for (const c of n.children) {
          if (wantSvg && c.localName === "svg" && c.className.split(/\s+/).includes("axylo-svg"))
            out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
      return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
    }
    addEventListener(type: string, fn: (e: unknown) => void): void {
      let set = this.listeners.get(type);
      if (!set) {
        set = new Set();
        this.listeners.set(type, set);
      }
      set.add(fn);
    }
    removeEventListener(type: string, fn: (e: unknown) => void): void {
      this.listeners.get(type)?.delete(fn);
    }
    dispatch(type: string, ev: Record<string, unknown> = {}): void {
      for (const fn of this.listeners.get(type) ?? []) fn(ev);
    }
  }
  class FakeDoc {
    documentElement = new DomNode("html", this);
    defaultView = {
      getComputedStyle: () => ({ getPropertyValue: () => "" }),
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      requestAnimationFrame: (cb: () => void) => {
        cb();
        return 1;
      },
      cancelAnimationFrame() {},
    };
    createElement(tag: string): DomNode {
      return new DomNode(tag, this);
    }
    createElementNS(_ns: string, tag: string): DomNode {
      return new DomNode(tag, this);
    }
  }

  type Node = DomNode;
  const tipOf = (svg: Node): Node | undefined => svg.closest("figure")!.children.find((n) => n.className === "axylo-tooltip");
  // Scans the stage until the lookup reports a hit; returns the shown text or null if nothing was hit anywhere.
  const sweep = (svg: Node): string | null => {
    for (let y = 5; y < 400; y += 10)
      for (let x = 5; x < 640; x += 10) {
        svg.dispatch("pointermove", { clientX: x, clientY: y });
        const tip = tipOf(svg);
        if (tip && !tip.hidden) return tip.textContent;
      }
    return null;
  };

  const cases: readonly [string, (el: HTMLElement, f: ReturnType<typeof tooltip>) => { ready: Promise<void>; destroy(): void }, readonly string[]][] = [
    ["donut", (el, f) => donut(el, { label: "Fruit", data: [{ label: "Apples", value: 3 }, { label: "Pears", value: 1 }] }, { features: [f] }), ["Apples", "Pears"]],
    ["bar", (el, f) => bar(el, { label: "Sales", categories: ["North", "South"], series: [{ name: "Q1", values: [4, 6] }] }, { features: [f] }), ["North", "South"]],
    ["sankey", (el, f) => sankey(el, { label: "Flow", links: [{ source: "Coal", target: "Power", value: 5 }] }, { features: [f] }), ["Coal", "Power"]],
    ["chord", (el, f) => chord(el, { label: "Trade", labels: ["Alpha", "Beta"], matrix: [[0, 4], [2, 0]] }, { features: [f] }), ["Alpha", "Beta"]],
    ["line", (el, f) => line(el, { label: "Temp", data: { x: [0, 1, 2], series: [{ name: "Oslo", values: [2, 5, 8] }] }, yDomain: [0, 10] }, { features: [f] }), ["Oslo"]],
  ];

  for (const [name, mountIt, names] of cases) {
    it(`${name}: default tooltip shows the driver reading naming a fixture item; custom text wins`, async () => {
      const fdoc = new FakeDoc();
      const el = fdoc.createElement("div");
      const c = mountIt(el as unknown as HTMLElement, tooltip({ radius: 1e6 }));
      await c.ready;
      const svg = el.querySelectorAll("svg.axylo-svg")[0]!;
      const text = sweep(svg);
      expect(text).not.toBeNull();
      expect(names.some((n) => text!.includes(n))).toBe(true);
      c.destroy();
      expect(svg.listeners.get("pointermove")?.size ?? 0).toBe(0);
      expect(tipOf(svg)).toBeUndefined();

      const el2 = fdoc.createElement("div");
      const seen: number[] = [];
      const c2 = mountIt(el2 as unknown as HTMLElement, tooltip({ radius: 1e6, text: (i) => (seen.push(i), `custom ${i}`) }));
      await c2.ready;
      const svg2 = el2.querySelectorAll("svg.axylo-svg")[0]!;
      const custom = sweep(svg2);
      expect(custom).toBe(`custom ${seen[seen.length - 1]}`);
      c2.destroy();
    });
  }

  it("an explicit null from custom text suppresses the tip", async () => {
    const fdoc = new FakeDoc();
    const el = fdoc.createElement("div");
    const c = donut(el as unknown as HTMLElement, { data: [{ label: "Apples", value: 3 }] }, { features: [tooltip({ radius: 1e6, text: () => null })] });
    await c.ready;
    expect(sweep(el.querySelectorAll("svg.axylo-svg")[0]!)).toBeNull();
    c.destroy();
  });

  it("two charts in one host each read their own stage and clean up independently", async () => {
    const fdoc = new FakeDoc();
    const el = fdoc.createElement("div");
    const a = donut(el as unknown as HTMLElement, { data: [{ label: "Apples", value: 3 }] }, { features: [tooltip({ radius: 1e6 })] });
    const b = sankey(el as unknown as HTMLElement, { links: [{ source: "Coal", target: "Power", value: 5 }] }, { features: [tooltip({ radius: 1e6 })] });
    await Promise.all([a.ready, b.ready]);
    const [sa, sb] = el.querySelectorAll("svg.axylo-svg");
    expect(sa).toBeDefined();
    expect(sb).toBeDefined();
    expect(sa!.listeners.get("pointermove")?.size).toBe(1);
    expect(sb!.listeners.get("pointermove")?.size).toBe(1);
    expect(sweep(sa!)).toContain("Apples");
    expect(sweep(sb!)).toMatch(/Coal|Power/);
    a.destroy();
    expect(sa!.listeners.get("pointermove")?.size ?? 0).toBe(0);
    expect(sb!.listeners.get("pointermove")?.size).toBe(1);
    b.destroy();
    expect(sb!.listeners.get("pointermove")?.size ?? 0).toBe(0);
  });

  it("zoom on line binds its own stage, zooms the x domain and resets", async () => {
    const fdoc = new FakeDoc();
    const el = fdoc.createElement("div");
    const opts: LineOptions = { data: { x: [0, 10, 20], series: [{ name: "Oslo", values: [2, 5, 8] }] }, yDomain: [0, 10] };
    const c = line(el as unknown as HTMLElement, opts, { features: [zoom()] });
    await c.ready;
    const svg = el.querySelectorAll("svg.axylo-svg")[0]!;
    expect(svg.listeners.get("wheel")?.size).toBe(1);
    c.zoom.setDomain([5, 15]);
    expect(c.zoom.domain()).toEqual([5, 15]);
    // Wheel-in at the centre with the default factor shrinks around the pivot 10.
    // Plot rect is left=48, width=580 -> center pixel is 48 + 580/2 = 338 (x = 10 on [0, 20]).
    svg.dispatch("wheel", { clientX: 338, deltaY: -1, preventDefault() {} });
    const d = c.zoom.domain()!;
    expect(d[0]).toBeCloseTo(10 - 5 / 1.2);
    expect(d[1]).toBeCloseTo(10 + 5 / 1.2);
    c.zoom.reset();
    expect(c.zoom.domain()).toBeNull();
    c.destroy();
    expect(svg.listeners.get("wheel")?.size ?? 0).toBe(0);
  });

  it("setDomain and reset before zoom's ready reaction keep a fast stream delta drained in the first frame", async () => {
    const fdoc = new FakeDoc();
    const queued: (() => void)[] = [];
    fdoc.defaultView.requestAnimationFrame = (cb: () => void) => {
      queued.push(cb);
      return queued.length;
    };
    const el = fdoc.createElement("div");
    const opts: LineOptions = { data: { x: [0, 1, 2], series: [{ name: "S", values: [2, 5, 8] }] }, yDomain: [0, 10] };
    let early: { n: number; domain: readonly [number, number] | null } | null = null;
    // Listed before zoom, so its ready reaction runs first: the delta and setDomain land before zoom binds its svg.
    const probe = {
      id: "probe",
      setup(host: { chart: { ready: Promise<unknown> } }) {
        host.chart.ready.then(() => {
          c.stream.append(3, 6);
          while (queued.length > 0) queued.shift()!();
          early = { n: (internalsOf(c)!.state() as LineState).n, domain: null };
          c.zoom.setDomain([1, 3]);
          while (queued.length > 0) queued.shift()!();
          early.domain = c.zoom.domain();
        });
        return {};
      },
    } as unknown as FeaturePlugin<ShellHost<LineOptions, unknown, never>, object, "probe">;
    const c = line(el as unknown as HTMLElement, opts, { features: [stream({ keep: 10, series: 1 }), probe, zoom()] });
    while (queued.length > 0) queued.shift()!();
    await c.ready;
    const committed = (): { x: number[]; y: number[] } => {
      const st = internalsOf(c)!.state() as LineState;
      return { x: Array.from(st.x).slice(0, st.n), y: Array.from(st.ys[0]!).slice(0, st.n) };
    };
    expect(early).toEqual({ n: 1, domain: [1, 3] });
    let data = committed();
    expect(data).toEqual({ x: [3], y: [6] });
    c.zoom.reset();
    while (queued.length > 0) queued.shift()!();
    await c.ready;
    while (queued.length > 0) queued.shift()!();
    data = committed();
    expect(c.zoom.domain()).toBeNull();
    expect(data).toEqual({ x: [3], y: [6] });
    c.destroy();
  });
});

describe("K1b bundle isolation", () => {
  const src = path.resolve(__dirname, "../src");
  const lineBytes = async (contents: string): Promise<number> => {
    const r = await build({
      stdin: { contents, resolveDir: src },
      bundle: true,
      write: false,
      format: "esm",
      minify: true,
      treeShaking: true,
      metafile: true,
      logLevel: "silent",
      define: { __DEV__: "false", __BENCH__: "false" },
    });
    let total = 0;
    for (const out of Object.values(r.metafile.outputs))
      for (const [file, info] of Object.entries(out.inputs)) if (file.endsWith("charts/line.ts")) total += info.bytesInOutput;
    return total;
  };
  it("donut + tooltip and sankey + tooltip emit 0 B of charts/line.ts", async () => {
    expect(await lineBytes(`export { donut } from './charts/donut.ts'; export { tooltip } from './features/tooltip.ts';`)).toBe(0);
    expect(await lineBytes(`export { sankey } from './charts/sankey.ts'; export { tooltip } from './features/tooltip.ts';`)).toBe(0);
  });
  it("standalone zoom emits 0 B of charts/line.ts and tooltip/zoom no longer export ownSvg", async () => {
    expect(await lineBytes(`export { zoom } from './features/zoom.ts';`)).toBe(0);
    expect(await lineBytes(`export { donut } from './charts/donut.ts'; export { tooltip } from './features/tooltip.ts'; export { zoom } from './features/zoom.ts';`)).toBe(0);
    const lineModule: Record<string, unknown> = await import("../src/charts/line");
    expect(lineModule.ownSvg).toBeUndefined();
  });
});
