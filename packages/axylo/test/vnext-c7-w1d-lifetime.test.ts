// C7 W1D: a live chart's diagnostic history is bounded, and the summary paragraph rewrites one Text node in place.
// Expected values follow the task statement and spec 3.5 (every diagnostic still reaches the sink and subscribers).
import { describe, expect, it } from "vitest";
import { mount } from "../src/shell/index";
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

async function setup(options: Opts, summary?: (s: State) => string) {
  const doc = new FakeDoc();
  const el = doc.createElement("div");
  const upstream: Diagnostic[] = [];
  const chart = mount(el as unknown as HTMLElement, makeDriver(summary), {
    options,
    sink: { report: (d) => upstream.push(d) },
  });
  const heard: unknown[] = [];
  chart.on("diagnostic", (d) => heard.push(d));
  await chart.ready;
  doc.flush();
  return { doc, el, chart, upstream, heard };
}

const RENDERS = 10_000;
const MAX = 128;
const repeated: Diagnostic = {
  code: "AX185",
  severity: "hint",
  field: "cells",
  message: "Cells merge on screen.",
};

describe("C7 W1D bounded diagnostic history", () => {
  it("logs a render condition repeated on every render once, while delivering every report", async () => {
    const warn = () => [repeated];
    const { doc, chart, upstream, heard } = await setup({ values: [1], warn });
    for (let i = 0; i < RENDERS; i++) {
      chart.update({ values: [1, i], warn });
      doc.flush();
    }
    // The mount's own first render reported it too.
    expect(upstream).toHaveLength(RENDERS + 1);
    expect(heard).toHaveLength(RENDERS + 1);
    expect(upstream.every((d) => d === repeated)).toBe(true);
    expect(chart.diagnostics()).toEqual([repeated]);
    chart.destroy();
  });

  it("re-arms a render condition after a clean render and when the condition changes", async () => {
    const quiet = { value: false };
    const warn = (): Diagnostic[] => (quiet.value ? [] : [repeated]);
    const { doc, chart, upstream } = await setup({ values: [1], warn });
    const render = () => {
      chart.update({ values: [2], warn });
      doc.flush();
    };
    render();
    expect(chart.diagnostics()).toHaveLength(1);
    quiet.value = true;
    render();
    expect(chart.diagnostics()).toHaveLength(1);
    quiet.value = false;
    render();
    render();
    expect(chart.diagnostics()).toEqual([repeated, repeated]);
    // A different index is a different condition, so it is logged at once.
    const moved = { ...repeated, index: 3 };
    chart.update({ values: [2], warn: () => [moved] });
    doc.flush();
    expect(chart.diagnostics()).toEqual([repeated, repeated, moved]);
    expect(upstream).toHaveLength(5);
    chart.destroy();
  });

  it("keeps the latest 128 distinct render diagnostics in FIFO order and hands out independent snapshots", async () => {
    const warn = (n: number): Diagnostic[] => [
      { code: "AX185", severity: "warning", field: `f${n}`, index: n },
    ];
    const { doc, chart, upstream, heard } = await setup({ values: [1], warn });
    for (let i = 0; i < RENDERS; i++) {
      chart.update({ values: [i + 1], warn });
      doc.flush();
      expect(chart.diagnostics().length).toBeLessThanOrEqual(MAX);
    }
    const total = RENDERS + 1;
    expect(upstream).toHaveLength(total);
    expect(heard).toHaveLength(RENDERS + 1);
    const log = chart.diagnostics();
    expect(log.map((d) => d.index)).toEqual(Array.from({ length: MAX }, (_, k) => total - MAX + k));
    expect(log.map((d) => d.field)).toEqual(
      Array.from({ length: MAX }, (_, k) => `f${total - MAX + k}`),
    );
    const snapshot = chart.diagnostics() as Diagnostic[];
    expect(snapshot).not.toBe(log);
    snapshot.length = 0;
    snapshot.push(repeated);
    expect(chart.diagnostics()).toEqual(log);
    chart.destroy();
  });

  it("bounds one render that reports many distinct conditions, every time it repeats", async () => {
    const warn = (): Diagnostic[] =>
      Array.from({ length: 300 }, (_, i) => ({ code: "AX185", severity: "warning", index: i }));
    const { doc, chart, upstream } = await setup({ values: [1], warn });
    for (let i = 0; i < 50; i++) {
      chart.update({ values: [1], warn });
      doc.flush();
    }
    expect(upstream).toHaveLength(300 * 51);
    expect(chart.diagnostics().length).toBe(MAX);
    chart.destroy();
  });

  it("a healthy chart reports nothing, and rejected updates still report every time", async () => {
    const { chart, upstream, heard } = await setup({ values: [1, 2] });
    const empty = chart.diagnostics();
    expect(empty).toEqual([]);
    expect(chart.diagnostics()).not.toBe(empty);
    expect(upstream).toEqual([]);
    chart.update({ values: [] });
    chart.update({ values: [] });
    const rejected = { code: "AX100", severity: "error", field: "values" };
    // Rejections are input conditions, not render conditions, so each one is kept.
    expect(chart.diagnostics()).toEqual([rejected, rejected]);
    expect(upstream).toEqual([rejected, rejected]);
    expect(heard).toEqual([rejected, rejected]);
    chart.destroy();
  });
});

describe("C7 W1D summary Text node reuse", () => {
  it("rewrites the same Text node on every accepted update with no childList mutation", async () => {
    const { doc, el, chart } = await setup({ values: [1] });
    const p = el.find("p")[0]!;
    expect(p.className).toContain("axylo-sr");
    const text = p.firstChild;
    expect(text?.nodeType).toBe(3);
    const before = p.childListMutations;
    for (let i = 0; i < 300; i++) {
      chart.update({ values: [1, i, i + 1] });
      doc.flush();
      expect(p.textContent).toBe(`3 points, last ${i + 1}`);
      expect(p.firstChild).toBe(text);
    }
    expect(p.childNodes).toHaveLength(1);
    expect(p.childListMutations - before).toBe(0);
    expect(el.find("figure")[0]!.getAttribute("aria-describedby")).toBe(p.id);
    chart.destroy();
  });

  it("creates the Text node once when the summary starts empty, then reuses it", async () => {
    const { doc, el, chart } = await setup({ values: [0] }, (s) =>
      s.values[0] ? `first ${s.values[0]}` : "",
    );
    const p = el.find("p")[0]!;
    expect(p.firstChild).toBeNull();
    const before = p.childListMutations;
    chart.update({ values: [1] });
    doc.flush();
    expect(p.textContent).toBe("first 1");
    const text = p.firstChild;
    expect(text?.nodeType).toBe(3);
    for (let i = 2; i < 20; i++) {
      chart.update({ values: [i] });
      doc.flush();
    }
    expect(p.textContent).toBe("first 19");
    expect(p.firstChild).toBe(text);
    expect(p.childListMutations - before).toBe(1);
    chart.destroy();
  });

  it("falls back to textContent on a minimal fake DOM without Text nodes", async () => {
    const doc = new FakeDoc();
    // A paragraph that only stores textContent, as minimal test DOMs do.
    const make = doc.createElement.bind(doc);
    let p: (FakeEl & { plain: string }) | undefined;
    doc.createElement = (tag: string) => {
      const node = make(tag);
      if (tag !== "p") return node;
      Object.defineProperty(node, "firstChild", { get: () => undefined });
      Object.defineProperty(node, "textContent", {
        get: () => p!.plain,
        set: (t: string) => {
          p!.plain = t;
        },
      });
      p = node as FakeEl & { plain: string };
      return node;
    };
    const el = doc.createElement("div");
    const chart = mount(el as unknown as HTMLElement, makeDriver(), { options: { values: [1] } });
    await chart.ready;
    doc.flush();
    expect(p!.textContent).toBe("1 points, last 1");
    for (let i = 0; i < 10; i++) {
      chart.update({ values: [1, i] });
      doc.flush();
      expect(p!.textContent).toBe(`2 points, last ${i}`);
    }
    chart.destroy();
  });
});
