// C14 Stream B: 200+ mount → update → resize → openTable → destroy cycles leave nothing registered.
// Expected values follow the task statement: zero leaked nodes, listeners, observer targets and service entries.
import { describe, expect, it } from "vitest";
import { mount } from "../src/shell/index";
import { servicesFor } from "../src/shell/services";
import type { ChartDriver, Diagnostic, DiagnosticSink } from "../src/shell/contracts";

type Listener = (event: unknown) => void;

// Models the DOM parts the shell touches, with real Text-node semantics so childList mutations can be counted.
class FakeText {
  readonly nodeType = 3;
  parentNode: FakeEl | null = null;
  constructor(public data: string) {}
  get textContent(): string {
    return this.data;
  }
  get nextSibling(): FakeNode | null {
    return sibling(this);
  }
}
class FakeEl {
  readonly nodeType = 1;
  childNodes: FakeNode[] = [];
  parentNode: FakeEl | null = null;
  childListMutations = 0;
  attrs = new Map<string, string>();
  listeners = new Map<string, Set<Listener>>();
  className = "";
  id = "";
  clientWidth = 400;
  clientHeight = 300;
  constructor(
    readonly tagName: string,
    readonly ownerDocument: FakeDoc,
  ) {}
  get children(): FakeEl[] {
    return this.childNodes.filter((n): n is FakeEl => n instanceof FakeEl);
  }
  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null;
  }
  get nextSibling(): FakeNode | null {
    return sibling(this);
  }
  get lastElementChild(): FakeEl | null {
    return this.children.at(-1) ?? null;
  }
  get textContent(): string {
    return this.childNodes.map((n) => n.textContent).join("");
  }
  set textContent(text: string) {
    for (const n of this.childNodes) n.parentNode = null;
    this.childNodes = [];
    if (text) this.adopt(new FakeText(text));
    this.childListMutations++;
  }
  private adopt(n: FakeNode): void {
    n.parentNode?.removeChild(n);
    n.parentNode = this;
    this.childNodes.push(n);
  }
  append(...nodes: FakeNode[]): void {
    for (const n of nodes) this.adopt(n);
    this.childListMutations++;
  }
  replaceChildren(...nodes: FakeNode[]): void {
    this.textContent = "";
    this.append(...nodes);
  }
  removeChild(n: FakeNode): void {
    this.childNodes = this.childNodes.filter((c) => c !== n);
    n.parentNode = null;
    this.childListMutations++;
  }
  remove(): void {
    this.parentNode?.removeChild(this);
  }
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, String(v));
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  removeAttribute(k: string): void {
    this.attrs.delete(k);
  }
  addEventListener(t: string, l: Listener): void {
    let s = this.listeners.get(t);
    if (!s) this.listeners.set(t, (s = new Set()));
    s.add(l);
  }
  removeEventListener(t: string, l: Listener): void {
    this.listeners.get(t)?.delete(l);
  }
  focus(): void {}
  find(tag: string): FakeEl[] {
    return this.children.flatMap((c) => [...(c.tagName === tag ? [c] : []), ...c.find(tag)]);
  }
}
type FakeNode = FakeText | FakeEl;
function sibling(n: FakeNode): FakeNode | null {
  const list = n.parentNode?.childNodes ?? [];
  return list[list.indexOf(n) + 1] ?? null;
}
class FakeDoc {
  documentElement: FakeEl;
  defaultView: Record<string, unknown>;
  frames: (() => void)[] = [];
  constructor() {
    this.documentElement = new FakeEl("html", this);
    const doc = this;
    this.defaultView = {
      // The stylesheet probe reads as present, so the one-off dev hint never joins the diagnostic counts.
      getComputedStyle: () => ({
        getPropertyValue: (n: string) => (n === "--axylo-stylesheet" ? "1" : ""),
      }),
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      ResizeObserver: class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
      MutationObserver: class {
        observe() {}
        disconnect() {}
      },
      requestAnimationFrame: (cb: () => void) => doc.frames.push(cb),
      cancelAnimationFrame: () => {},
    };
  }
  createElement(tag: string): FakeEl {
    return new FakeEl(tag, this);
  }
  createElementNS(_ns: string, tag: string): FakeEl {
    return new FakeEl(tag, this);
  }
  createTextNode(text: string): FakeText {
    return new FakeText(text);
  }
  // Runs queued animation frames synchronously, so thousands of renders need no real time.
  flush(): void {
    while (this.frames.length) this.frames.shift()!();
  }
}

interface Opts {
  values: number[];
  warn?: (render: number) => Diagnostic[];
}
interface State {
  values: number[];
  warn?: Opts["warn"];
  sink: DiagnosticSink;
}
function makeDriver(
  summary: (s: State) => string = (s) => `${s.values.length} points, last ${s.values.at(-1)}`,
) {
  let renders = 0;
  const driver: ChartDriver<Opts, State, number, number> = {
    kind: "test",
    // Like the real charts, the sink is kept in state so render-time conditions report through it.
    prepare: (o, sink) => {
      if (o.values.length === 0) {
        sink.report({ code: "AX100", severity: "error", field: "values" });
        return { ok: false };
      }
      return { ok: true, state: { values: o.values, warn: o.warn, sink }, dirty: 1 };
    },
    measureAndRender: (s) => {
      const n = renders++;
      for (const d of s.warn?.(n) ?? []) s.sink.report(d);
    },
    summary,
    readPoint: (s, i) =>
      i >= 0 && i < s.values.length ? { index: i, point: s.values[i]!, text: `point ${i}` } : null,
    navigate: (_s, i) => i,
    table: (s, page, size) => ({
      columns: ["v"],
      rows: s.values.slice(page * size, page * size + size).map((v) => [String(v)]),
      page,
      pageSize: size,
      total: s.values.length,
    }),
    createLookup: () => ({ hit: () => null }),
  };
  return driver;
}

// Counts live observer targets and window/document listeners, so any registration a destroy misses shows up.
function instrument(doc: FakeDoc) {
  const resizeTargets = new Set<object>();
  const mutationTargets = new Set<object>();
  const view = doc.defaultView;
  view.ResizeObserver = class {
    observe(t: object) {
      resizeTargets.add(t);
    }
    unobserve(t: object) {
      resizeTargets.delete(t);
    }
    disconnect() {
      resizeTargets.clear();
    }
  };
  view.MutationObserver = class {
    own = new Set<object>();
    observe(t: object) {
      this.own.add(t);
      mutationTargets.add(t);
    }
    disconnect() {
      for (const t of this.own) mutationTargets.delete(t);
      this.own.clear();
    }
  };
  let globalListeners = 0;
  const track = (target: Record<string, unknown>) => {
    target.addEventListener = () => globalListeners++;
    target.removeEventListener = () => globalListeners--;
  };
  track(view);
  track(doc as unknown as Record<string, unknown>);
  return { resizeTargets, mutationTargets, listeners: () => globalListeners };
}

const CYCLES = 240;

describe("C14 lifetime and memory retention", () => {
  it(`${CYCLES} full lifecycles leave no nodes, listeners, observer targets or service entries`, async () => {
    const doc = new FakeDoc();
    const probe = instrument(doc);
    const host = doc.createElement("div");
    const services = servicesFor(doc as unknown as Document);
    for (let i = 0; i < CYCLES; i++) {
      const chart = mount(host as unknown as HTMLElement, makeDriver(), {
        options: { values: [1, 2, 3, i] },
      });
      chart.on("render", () => {});
      await chart.ready;
      doc.flush();
      chart.update({ values: [i, i + 1] });
      chart.resize(320, 200);
      // Back to observed sizing, so the ResizeObserver registration is taken and released again.
      chart.resize(undefined as never, undefined as never);
      chart.openTable(0);
      const mode = i % 4;
      // 0: destroy with a frame queued; 1: with the table open; 2: after closing it; 3: frame queued and table open.
      if (mode === 2) {
        doc.flush();
        chart.closeTable();
      } else if (mode === 1) doc.flush();
      chart.destroy();
      // Checked before any flush: a queued frame must be withdrawn, not merely left to no-op.
      expect(services.counts()).toEqual({ size: 0, theme: 0, detach: 0, pending: 0 });
      expect(host.childNodes.length).toBe(0);
      doc.flush();
    }
    expect(services.counts()).toEqual({ size: 0, theme: 0, detach: 0, pending: 0 });
    expect(probe.resizeTargets.size).toBe(0);
    expect(probe.mutationTargets.size).toBe(0);
    expect(probe.listeners()).toBe(0);
    expect(doc.frames.length).toBe(0);
  });

  it("a destroy before the first frame rejects ready and leaves nothing behind", async () => {
    const doc = new FakeDoc();
    const probe = instrument(doc);
    const host = doc.createElement("div");
    for (let i = 0; i < 200; i++) {
      const chart = mount(host as unknown as HTMLElement, makeDriver(), {
        options: { values: [i] },
      });
      chart.destroy();
      await expect(chart.ready).rejects.toThrow("destroyed before ready");
    }
    doc.flush();
    expect(host.childNodes.length).toBe(0);
    expect(servicesFor(doc as unknown as Document).counts()).toEqual({
      size: 0,
      theme: 0,
      detach: 0,
      pending: 0,
    });
    expect(probe.resizeTargets.size + probe.mutationTargets.size + probe.listeners()).toBe(0);
  });

  it("a rejected mount registers nothing", () => {
    const doc = new FakeDoc();
    const probe = instrument(doc);
    const host = doc.createElement("div");
    for (let i = 0; i < 200; i++)
      expect(() =>
        mount(host as unknown as HTMLElement, makeDriver(), { options: { values: [] } }),
      ).toThrow();
    expect(servicesFor(doc as unknown as Document).counts()).toEqual({
      size: 0,
      theme: 0,
      detach: 0,
      pending: 0,
    });
    expect(probe.resizeTargets.size + probe.mutationTargets.size + probe.listeners()).toBe(0);
  });

  const gc = (globalThis as { gc?: () => void }).gc;
  // Collection is only observable with --expose-gc; without it this case is skipped, not passed.
  it.skipIf(!gc)(
    "a destroyed handle that is still held does not retain its data or state",
    async () => {
      const doc = new FakeDoc();
      const host = doc.createElement("div");
      const held: unknown[] = [];
      const refs: WeakRef<object>[] = [];
      // Each cycle runs in its own frame, so only the shell (never this test's locals) could keep its data.
      const cycle = async (i: number) => {
        const values = [i, i + 1];
        refs.push(new WeakRef(values));
        const chart = mount(host as unknown as HTMLElement, makeDriver(), { options: { values } });
        await chart.ready;
        doc.flush();
        chart.openTable(0);
        chart.destroy();
        held.push(chart);
      };
      for (let i = 0; i < 200; i++) await cycle(i);
      for (let k = 0; k < 4; k++) {
        await new Promise((r) => setTimeout(r, 0));
        gc!();
      }
      expect(refs.flatMap((r, i) => (r.deref() ? [i] : []))).toEqual([]);
      expect(held.length).toBe(200);
    },
  );
});
